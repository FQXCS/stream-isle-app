# -*- coding: utf-8 -*-
"""Task 6 矩阵④ throwaway 观测脚本：被动第二客户端（active:false，不开门控）逐秒计 JPEG 帧。

手机活跃时门控开 → 观测者收心跳帧（≈2fps）；手机退后台 active:false → 门控关 → 0 帧；
回前台重连 active:true → 恢复。逐秒打印帧数供矩阵④「TV 帧停/恢复」证据。
用法：python -I test_scripts/remote_view_frame_observer.py --host 127.0.0.1 --token <token> --seconds 35
"""
import argparse
import json
import socket
import struct
import time

FRAME_TYPE_JSON = 0x01
FRAME_TYPE_JPEG = 0x02


def pack_json(obj):
    payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    return struct.pack(">BI", FRAME_TYPE_JSON, len(payload)) + payload


def read_frame(sock):
    header = b""
    while len(header) < 5:
        chunk = sock.recv(5 - len(header))
        if not chunk:
            return None
        header += chunk
    ftype, length = struct.unpack(">BI", header)
    payload = b""
    while len(payload) < length:
        chunk = sock.recv(length - len(payload))
        if not chunk:
            return None
        payload += chunk
    return ftype, payload


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=19655)
    parser.add_argument("--token", required=True)
    parser.add_argument("--seconds", type=float, default=35.0)
    args = parser.parse_args()

    sock = socket.create_connection((args.host, args.port), timeout=5)
    sock.settimeout(1.0)
    sock.sendall(pack_json({"type": "hello", "v": 1, "token": args.token,
                            "deviceName": "帧观测者", "clientW": 1, "clientH": 1}))
    # 等 welcome
    deadline = time.time() + 5
    while time.time() < deadline:
        frame = read_frame(sock)
        if frame and frame[0] == FRAME_TYPE_JSON:
            msg = json.loads(frame[1])
            if msg.get("type") == "welcome":
                break
    else:
        raise SystemExit("[FAIL] 未收到 welcome")
    # 观测者自身不活跃：门控只由手机活跃态驱动
    sock.sendall(pack_json({"type": "active", "active": False}))
    print("[OBS] 已连接（active:false 被动观测），逐秒帧数：", flush=True)

    start = time.time()
    bucket = int(start)
    count = 0
    while time.time() - start < args.seconds:
        try:
            frame = read_frame(sock)
        except socket.timeout:
            frame = None
        now = time.time()
        if int(now) != bucket:
            print(f"[OBS] t={bucket - int(start):>2}s frames={count}", flush=True)
            bucket = int(now)
            count = 0
        if frame is None:
            continue
        if frame[0] == FRAME_TYPE_JPEG:
            count += 1
        elif frame[0] == FRAME_TYPE_JSON:
            msg = json.loads(frame[1])
            if msg.get("type") == "ping":
                sock.sendall(pack_json({"type": "pong", "t": msg.get("t", 0)}))
    print(f"[OBS] t={int(time.time()) - int(start):>2}s frames={count}", flush=True)
    sock.close()


if __name__ == "__main__":
    main()
