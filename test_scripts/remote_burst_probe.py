# -*- coding: utf-8 -*-
"""R1 全面测试补充脚本：截屏两态帧率探测（静态心跳 / 焦点爆发）。

mode_frames 的 poke/playback 走 Task 3 临时 JS 钩子（收口时已移除），R1 真实环境改用
注入 touch.swipe 驱动 TV 焦点移动 → TvPressable onFocus → remoteHostPoke → D14 爆发。
态 1 静默 6s 期望 ≈2fps；态 2 每 0.3s 发一次 swipe down 共 6s，期望 ≈10fps（爆发持续续期）。
用法：python -I test_scripts/remote_burst_probe.py --host 127.0.0.1 --token <token>
退出码：0 通过 / 1 失败。
"""
import argparse
import json
import select
import socket
import struct
import threading
import time

FRAME_TYPE_JSON = 0x01
FRAME_TYPE_JPEG = 0x02
CAPTURE_WIDTH = 1280
CAPTURE_HEIGHT = 720
# 爆发触发间隔（秒）：远小于 500ms 爆发窗口，持续续期
SWIPE_INTERVAL_S = 0.3
READ_TIMEOUT_S = 7.0


def pack_frame(frame_type: int, payload: bytes) -> bytes:
    """组一帧：1B 类型 + 4B 大端长度 + 载荷"""
    return struct.pack(">BI", frame_type, len(payload)) + payload


def pack_json(obj: dict) -> bytes:
    """组 JSON 消息帧"""
    return pack_frame(FRAME_TYPE_JSON, json.dumps(obj, ensure_ascii=False).encode("utf-8"))


def recv_exact(sock: socket.socket, size: int) -> bytes:
    """精确读 size 字节；EOF 抛 ConnectionError"""
    chunks = []
    remaining = size
    while remaining > 0:
        data = sock.recv(remaining)
        if not data:
            raise ConnectionError("对端关闭（EOF）")
        chunks.append(data)
        remaining -= len(data)
    return b"".join(chunks)


def read_any_frame(sock: socket.socket):
    """读一帧：返回 (类型, 载荷)"""
    header = recv_exact(sock, 5)
    frame_type, length = struct.unpack(">BI", header)
    payload = recv_exact(sock, length)
    return frame_type, payload


def jpeg_dimensions(data: bytes):
    """解析 JPEG SOF 段取宽高；非 JPEG 返回 None"""
    if data[:2] != b"\xff\xd8":
        return None
    index = 2
    total = len(data)
    while index + 4 <= total:
        if data[index] != 0xFF:
            index += 1
            continue
        marker = data[index + 1]
        if marker in (0xC0, 0xC1, 0xC2, 0xC3):
            height = struct.unpack(">H", data[index + 5:index + 7])[0]
            width = struct.unpack(">H", data[index + 7:index + 9])[0]
            return width, height
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            index += 2
            continue
        seg_len = struct.unpack(">H", data[index + 2:index + 4])[0]
        index += 2 + seg_len
    return None


def fps_of(timestamps: list) -> float:
    """区间法帧率：(n-1)/(末-首)；不足 2 帧返回 0"""
    if len(timestamps) < 2:
        return 0.0
    span = timestamps[-1] - timestamps[0]
    return (len(timestamps) - 1) / span if span > 0 else 0.0


def collect_frames(sock: socket.socket, seconds: float, send_lock: threading.Lock, swipe: bool):
    """收帧 seconds 秒：统计 JPEG 时间戳/字节、应答 ping；swipe 为真则后台周期发 swipe（up/down 交替防焦点到边空触发）"""
    jpeg_ts = []
    jpeg_bytes = 0
    first_dims = None
    stop_sender = threading.Event()
    if swipe:
        def send_swipes():
            directions = ("down", "up")
            index = 0
            while not stop_sender.is_set():
                try:
                    with send_lock:
                        sock.sendall(pack_json({"type": "touch", "kind": "swipe", "dir": directions[index % 2]}))
                    index += 1
                except OSError:
                    return
                stop_sender.wait(SWIPE_INTERVAL_S)
        threading.Thread(target=send_swipes, daemon=True).start()
    end = time.monotonic() + seconds
    sock.setblocking(True)
    try:
        while True:
            remaining = end - time.monotonic()
            if remaining <= 0:
                break
            ready, _, _ = select.select([sock], [], [], min(remaining, 0.5))
            if not ready:
                continue
            frame_type, payload = read_any_frame(sock)
            if frame_type == FRAME_TYPE_JPEG:
                jpeg_ts.append(time.monotonic())
                jpeg_bytes += len(payload)
                if first_dims is None:
                    first_dims = jpeg_dimensions(payload)
            elif frame_type == FRAME_TYPE_JSON:
                msg = json.loads(payload.decode("utf-8"))
                if msg.get("type") == "ping":
                    with send_lock:
                        sock.sendall(pack_json({"type": "pong", "t": msg.get("t")}))
    finally:
        stop_sender.set()
        time.sleep(SWIPE_INTERVAL_S)
    return jpeg_ts, jpeg_bytes, first_dims


def main() -> int:
    parser = argparse.ArgumentParser(description="R1 截屏两态帧率探测（真实 poke 触发路径）")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=19655)
    parser.add_argument("--token", required=True)
    parser.add_argument("--device-name", default="帧率探测器")
    parser.add_argument("--phase-seconds", type=float, default=6.0)
    args = parser.parse_args()

    sock = socket.create_connection((args.host, args.port), timeout=READ_TIMEOUT_S)
    sock.settimeout(READ_TIMEOUT_S)
    send_lock = threading.Lock()
    with sock:
        sock.sendall(pack_json({
            "type": "hello", "v": 1, "token": args.token,
            "deviceName": args.device_name, "clientW": 1080, "clientH": 2400,
        }))
        # 等 welcome（跳过编排器 state 广播）
        welcome = None
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            frame_type, payload = read_any_frame(sock)
            if frame_type != FRAME_TYPE_JSON:
                continue
            msg = json.loads(payload.decode("utf-8"))
            if msg.get("type") == "welcome":
                welcome = msg
                break
            if msg.get("type") == "error":
                print(f"[FAIL] 连接被拒：{msg}")
                return 1
        assert welcome is not None, "超时未收到 welcome"
        print(f"[PASS] welcome：tv={welcome.get('tvW')}x{welcome.get('tvH')} name={welcome.get('name')}")
        # 开门：首个活跃客户端 → 截屏循环启动（D13）
        with send_lock:
            sock.sendall(pack_json({"type": "active", "active": True}))

        # 态 1：静默心跳 ≈2fps（无 poke）
        ts, nbytes, dims = collect_frames(sock, args.phase_seconds, send_lock, swipe=False)
        fps = fps_of(ts)
        print(f"态1 静默心跳：{len(ts)} 帧 / {fps:.2f}fps / 均 {nbytes // max(1, len(ts))}B / 首帧 {dims}")
        ok = dims == (CAPTURE_WIDTH, CAPTURE_HEIGHT) and 1.5 <= fps <= 2.6
        print(f"[{'PASS' if ok else 'FAIL'}] 静默心跳（期望 {CAPTURE_WIDTH}x{CAPTURE_HEIGHT}、1.5~2.6fps）")
        result = ok

        # 态 2：swipe 注入驱动焦点移动 → poke 爆发 ≈10fps
        ts, nbytes, dims = collect_frames(sock, args.phase_seconds, send_lock, swipe=True)
        fps = fps_of(ts)
        print(f"态2 焦点爆发：{len(ts)} 帧 / {fps:.2f}fps / 均 {nbytes // max(1, len(ts))}B")
        ok = 8.5 <= fps <= 11.5
        print(f"[{'PASS' if ok else 'FAIL'}] 焦点爆发（期望 8.5~11.5fps）")
        result = result and ok

        with send_lock:
            sock.sendall(pack_json({"type": "bye", "reason": "探测结束"}))
    return 0 if result else 1


if __name__ == "__main__":
    sys_exit = main()
    import sys
    sys.exit(sys_exit)
