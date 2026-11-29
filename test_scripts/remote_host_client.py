# -*- coding: utf-8 -*-
"""镜像遥控 Task 2 宿主机侧验证脚本（throwaway 辅助，纯 stdlib，python 一律 -I 运行）。

打 TV 被控端 TCP 服务（expo-remote-host），帧格式 [1B 类型][4B 大端长度][payload]（遥控设计 §5.1）。
AVD 网络方子（REMOTE-S4）：宿主机先 `adb -s <TV序列号> forward tcp:19655 tcp:19655`，
本脚本打 127.0.0.1:19655 即达 TV 服务（forward 仅绑 loopback）。

验证矩阵（brief 2.3）用法：
    # 1) 正确 token → welcome（并验心跳 ping/pong）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token>
    # 2) 错 token → error AUTH + 断开
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token wrong --expect-auth
    # 3) 超大长度帧 → 断开且服务存活（脚本自动重连复验）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --bad-frame
    # 4) 双客户端并发 → 均 welcome
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --clients 2
    # 5) 第 5 个 → FULL（前 4 个 welcome）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --clients 5
    # 附加) 版本不匹配 → error VERSION
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --expect-version
    # Task 3) 截屏三态 + 门控矩阵（需 TV 侧临时 JS 触发把 play{task3-*} 转 poke/setPlaybackActive）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --frames
    # Task 3) 冷启动立即连接（先 force-stop + am start，脚本重试连接直至服务就绪）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --frames --connect-retries 40
    # Task 4) 点按注入（归一化坐标 X,Y；效果经 adb screencap 前后对比截图核验）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --tap 0.76,0.52
    # Task 4) 滑动注入（D-pad 方向焦点移动）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --swipe right
    # Task 4) 返回键注入（--repeat 2 连发两次验层级）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --back --repeat 2
    # Task 4) 矩阵⑤双客户端并发 tap 不崩
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <正确token> --concurrent-tap 0.5,0.5
    # Task 5) 在线保持（设备列表显示 deviceName；TV 配对页核对）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <token> --hold 30 --device-name 测试手机A
    # Task 5) 踢除/重置全断（保持期内断言断开；双客户端 --clients 不适用 hold，分别起两个进程）
    python -I test_scripts/remote_host_client.py --host 127.0.0.1 --token <token> --hold 30 --expect-disconnect

退出码：0 通过 / 1 失败。
"""
import argparse
import json
import select
import socket
import struct
import sys
import threading
import time

# 帧类型：JSON 消息帧（与 RemoteConstants.FRAME_TYPE_JSON 同值）
FRAME_TYPE_JSON = 0x01
# 帧类型：JPEG 截屏帧（与 RemoteConstants.FRAME_TYPE_JPEG 同值）
FRAME_TYPE_JPEG = 0x02
# 截屏目标规格（与 RemoteConstants.CAPTURE_WIDTH/HEIGHT 同值，验证 JPEG SOF 宽高）
CAPTURE_WIDTH = 1280
CAPTURE_HEIGHT = 720
# 周期 poke 间隔（秒）：远小于 500ms 爆发窗口，持续续期维持 10fps
POKE_INTERVAL_S = 0.15
# 协议版本（与 RemoteConstants.REMOTE_PROTOCOL_VERSION 同值）
PROTOCOL_VERSION = 1
# 最大并发认证客户端（与 RemoteConstants.MAX_CLIENTS 同值）
MAX_CLIENTS = 4
# 超大帧测试长度（2MB，超 1MB 上限）
BAD_FRAME_LENGTH = 2 * 1024 * 1024
# 读超时（秒）：心跳间隔 5s，等 ping 留 7s 余量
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


def read_frame(sock: socket.socket) -> dict:
    """读一帧并解析 JSON 载荷（仅测试 JSON 帧）"""
    header = recv_exact(sock, 5)
    frame_type, length = struct.unpack(">BI", header)
    payload = recv_exact(sock, length)
    if frame_type != FRAME_TYPE_JSON:
        raise AssertionError(f"期望 JSON 帧，实收类型 {frame_type:#x}")
    return json.loads(payload.decode("utf-8"))


def read_msg_skip_state(sock: socket.socket) -> dict:
    """读下一条非 state JSON 消息（Task 5 编排器会广播 state，跳过并打印；JPEG 帧亦跳过）。

    用于 welcome 之后等待特定消息（ping/pong）的场景，避免编排器 state 广播插队导致误判。
    """
    while True:
        frame_type, payload = read_any_frame(sock)
        if frame_type != FRAME_TYPE_JSON:
            continue
        msg = json.loads(payload.decode("utf-8"))
        if msg.get("type") == "state":
            print(f"[STATE] {json.dumps(msg.get('state'), ensure_ascii=False)}")
            continue
        return msg


def hello_frame(token: str, device_name: str, version: int = PROTOCOL_VERSION) -> bytes:
    """组 hello 鉴权消息"""
    return pack_json({
        "type": "hello",
        "v": version,
        "token": token,
        "deviceName": device_name,
        "clientW": 1080,
        "clientH": 2400,
    })


def touch_tap_frame(x: float, y: float) -> bytes:
    """组 touch.tap 消息（归一化坐标 0..1，Task 4 注入）"""
    return pack_json({"type": "touch", "kind": "tap", "x": x, "y": y})


def touch_swipe_frame(direction: str) -> bytes:
    """组 touch.swipe 消息（dir up/down/left/right → D-pad 键注入，Task 4）"""
    return pack_json({"type": "touch", "kind": "swipe", "dir": direction})


def key_back_frame() -> bytes:
    """组 key.back 消息（KEYCODE_BACK 注入，Task 4）"""
    return pack_json({"type": "key", "code": "back"})


def parse_tap(text: str):
    """解析 --tap X,Y 为归一化坐标浮点对（非法格式抛 ValueError）"""
    parts = text.split(",")
    if len(parts) != 2:
        raise ValueError(f"--tap 需 X,Y 两值：{text!r}")
    return float(parts[0]), float(parts[1])


def connect(host: str, port: int) -> socket.socket:
    """建连接（读超时覆盖心跳等待）"""
    sock = socket.create_connection((host, port), timeout=READ_TIMEOUT_S)
    sock.settimeout(READ_TIMEOUT_S)
    return sock


def expect_eof(sock: socket.socket) -> None:
    """断言对端已断开（recv 返回空 / RST）。

    Task 5：连接建立后编排器可能已广播 state（缓冲在途），先排空在途数据再判断开；
    超时仍可读视为未断开（失败）。
    """
    sock.settimeout(READ_TIMEOUT_S)
    deadline = time.monotonic() + READ_TIMEOUT_S
    while time.monotonic() < deadline:
        try:
            data = sock.recv(4096)
        except ConnectionResetError:
            return
        except socket.timeout:
            break
        if not data:
            return
        # 在途缓冲数据（如 state 广播）排空后继续等待断开
    raise AssertionError("期望断开，超时后连接仍存活")


def check_welcome(msg: dict) -> None:
    """核对 welcome 载荷（brief 裁决 2：R1 占位 state / decorView 尺寸 / Build.MODEL / 爆发 fps）"""
    assert msg.get("type") == "welcome", f"期望 welcome，实收 {msg}"
    assert msg.get("tvW", 0) > 0 and msg.get("tvH", 0) > 0, f"tvW/tvH 非法：{msg}"
    assert msg.get("fps") == 10, f"fps 应为爆发上限 10：{msg}"
    assert msg.get("name"), f"name 应取 Build.MODEL：{msg}"
    state = msg.get("state") or {}
    assert state.get("screen") == "unknown", f"state.screen 应为 R1 占位 unknown：{state}"
    assert state.get("input") == {"active": False, "field": None, "secure": False}, f"input 占位不符：{state}"
    assert state.get("playback") is None, f"playback 占位应为 null：{state}"


def mode_single(args) -> None:
    """矩阵 1：正确 token → welcome → 等心跳 ping → 回 pong → bye"""
    with connect(args.host, args.port) as sock:
        sock.sendall(hello_frame(args.token, args.device_name))
        welcome = read_frame(sock)
        check_welcome(welcome)
        print(f"[PASS] welcome 载荷：{json.dumps(welcome, ensure_ascii=False)}")
        # 心跳：服务端 5s 一发 ping，收到后回 pong（t 回显）；跳过编排器 state 广播
        ping = read_msg_skip_state(sock)
        assert ping.get("type") == "ping", f"期望心跳 ping，实收 {ping}"
        sock.sendall(pack_json({"type": "pong", "t": ping.get("t")}))
        print(f"[PASS] 心跳 ping 收到（t={ping.get('t')}），已回 pong")
        sock.sendall(pack_json({"type": "bye", "reason": "验证结束"}))
    print("[PASS] 矩阵 1：正确 token welcome + 心跳")


def mode_expect_error(args, expected_code: str) -> None:
    """矩阵 2 / 附加：错 token → AUTH；版本不匹配 → VERSION；随后断开"""
    version = 2 if expected_code == "VERSION" else PROTOCOL_VERSION
    with connect(args.host, args.port) as sock:
        sock.sendall(hello_frame(args.token, args.device_name, version=version))
        msg = read_frame(sock)
        assert msg.get("type") == "error", f"期望 error，实收 {msg}"
        assert msg.get("code") == expected_code, f"期望 {expected_code}，实收 {msg}"
        print(f"[PASS] error 载荷：{json.dumps(msg, ensure_ascii=False)}")
        expect_eof(sock)
    print(f"[PASS] 错凭证 {expected_code} 断开")


def mode_bad_frame(args) -> None:
    """矩阵 3：welcome 后发超大长度帧 → 被断开；重连再 welcome 证明服务存活"""
    with connect(args.host, args.port) as sock:
        sock.sendall(hello_frame(args.token, args.device_name))
        check_welcome(read_frame(sock))
        # 只发帧头（长度 2MB 超上限）+ 少量载荷：服务端应在长度校验处断开，不等载荷读满
        sock.sendall(struct.pack(">BI", FRAME_TYPE_JSON, BAD_FRAME_LENGTH) + b"x" * 16)
        expect_eof(sock)
    print("[PASS] 超大帧（2MB 长度）触发断开")
    with connect(args.host, args.port) as sock:
        sock.sendall(hello_frame(args.token, args.device_name))
        check_welcome(read_frame(sock))
        sock.sendall(pack_json({"type": "bye", "reason": "验证结束"}))
    print("[PASS] 矩阵 3：服务存活（重连 welcome 正常）")


def mode_concurrent(args) -> None:
    """矩阵 4/5：N 客户端并发 hello → 前 min(N,4) 个 welcome，其余 FULL"""
    count = args.clients
    socks = []
    try:
        for index in range(count):
            sock = connect(args.host, args.port)
            sock.sendall(hello_frame(args.token, f"{args.device_name}-{index + 1}"))
            socks.append(sock)
        welcomes = 0
        fulls = 0
        for index, sock in enumerate(socks):
            msg = read_frame(sock)
            if msg.get("type") == "welcome":
                check_welcome(msg)
                welcomes += 1
                print(f"[PASS] 客户端 {index + 1} welcome")
            elif msg.get("type") == "error" and msg.get("code") == "FULL":
                fulls += 1
                print(f"[PASS] 客户端 {index + 1} FULL：{msg.get('message')}")
                expect_eof(sock)
            else:
                raise AssertionError(f"客户端 {index + 1} 意外应答：{msg}")
        expected_welcome = min(count, MAX_CLIENTS)
        expected_full = max(0, count - MAX_CLIENTS)
        assert welcomes == expected_welcome and fulls == expected_full, (
            f"并发结果不符：welcome={welcomes}（期望 {expected_welcome}），FULL={fulls}（期望 {expected_full}）"
        )
        # 在线客户端 bye 收尾
        for sock in socks[:expected_welcome]:
            sock.sendall(pack_json({"type": "bye", "reason": "验证结束"}))
        print(f"[PASS] 并发 {count}：welcome={welcomes} / FULL={fulls}")
    finally:
        for sock in socks:
            sock.close()


def build_injection(args):
    """按 --tap/--swipe/--back 组注入消息帧（三者互斥，main 已校验）；返回 (帧, 描述)"""
    if args.tap:
        x, y = parse_tap(args.tap)
        return touch_tap_frame(x, y), f"tap({x},{y})"
    if args.swipe:
        return touch_swipe_frame(args.swipe), f"swipe({args.swipe})"
    return key_back_frame(), "back"


def mode_inject(args) -> None:
    """Task 4 单客户端注入：welcome → 发注入消息 → settle 等主线程处理 → bye。

    注入效果由宿主机 adb screencap 前后对比截图核验（脚本只负责送达消息）。
    --repeat N 连发 N 次（间隔 --settle），用于 back×2 等层级序列。
    """
    frame, label = build_injection(args)
    sock, _welcome = connect_welcome_retry(
        args.host, args.port, args.token, args.device_name, args.connect_retries
    )
    with sock:
        print(f"[PASS] welcome（注入 {label}）")
        for index in range(max(1, args.repeat)):
            sock.sendall(frame)
            print(f"[PASS] 已发送 {label}（第 {index + 1}/{args.repeat} 次）")
            time.sleep(args.settle)
        sock.sendall(pack_json({"type": "bye", "reason": "注入验证结束"}))
    print(f"[PASS] 注入 {label} 送达（效果见截图证据）")


def mode_concurrent_tap(args) -> None:
    """Task 4 矩阵⑤：双客户端并发 tap 不崩（Review Focus 4，last-write-wins）。

    两客户端均 welcome → 各起线程并发连发 --taps 次 tap → 收口后两连接均 ping→pong 验活
    → bye → 重连 welcome 验服务存活。app 是否崩溃由宿主机 logcat/pid 另行核验。
    """
    x, y = parse_tap(args.concurrent_tap)
    frame = touch_tap_frame(x, y)
    socks = []
    try:
        for index in range(2):
            sock, _welcome = connect_welcome_retry(
                args.host, args.port, args.token, f"{args.device_name}-{index + 1}", args.connect_retries
            )
            socks.append(sock)
            print(f"[PASS] 客户端 {index + 1} welcome")
        # 两线程并发连发 tap（主线程 Handler 串行注入，last-write-wins）
        errors = []

        def spam(sock: socket.socket, name: str):
            try:
                for _ in range(args.taps):
                    sock.sendall(frame)
                    time.sleep(0.01)
            except OSError as exc:
                errors.append(f"{name} 发送异常：{exc}")

        threads = [
            threading.Thread(target=spam, args=(socks[i], f"客户端{i + 1}"), daemon=True)
            for i in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30.0)
        assert not errors, f"并发 tap 发送失败：{errors}"
        print(f"[PASS] 双客户端各连发 {args.taps} 次 tap（并发）")
        # 两连接均验活：主动 ping → pong（并发注入后连接不应断开）
        for index, sock in enumerate(socks):
            sock.sendall(pack_json({"type": "ping", "t": 100 + index}))
            msg = read_msg_skip_state(sock)
            assert msg.get("type") == "pong", f"客户端 {index + 1} 并发后应存活（pong），实收 {msg}"
            print(f"[PASS] 客户端 {index + 1} 并发 tap 后连接存活（pong）")
        for sock in socks:
            sock.sendall(pack_json({"type": "bye", "reason": "并发验证结束"}))
    finally:
        for sock in socks:
            sock.close()
    # 服务存活复验：重连 welcome
    with connect(args.host, args.port) as sock:
        sock.sendall(hello_frame(args.token, args.device_name))
        check_welcome(read_frame(sock))
        sock.sendall(pack_json({"type": "bye", "reason": "验证结束"}))
    print(f"[PASS] 矩阵⑤：双客户端并发 tap 不崩 + 服务存活（重连 welcome）")


def mode_hold(args) -> None:
    """Task 5：连接并在线保持 --hold 秒（应答 ping），打印 state 广播，检测断开。

    矩阵②设备列表显示（保持在线，TV 配对页显示 deviceName）；
    矩阵③④踢除/重置全断（--expect-disconnect 断言保持期内发生断开）。
    """
    sock, _welcome = connect_welcome_retry(
        args.host, args.port, args.token, args.device_name, args.connect_retries
    )
    disconnected = False
    with sock:
        print(f"[PASS] welcome（hold {args.hold}s，deviceName={args.device_name}）")
        end = time.monotonic() + args.hold
        sock.setblocking(True)
        while True:
            remaining = end - time.monotonic()
            if remaining <= 0:
                break
            ready, _, _ = select.select([sock], [], [], min(remaining, 0.5))
            if not ready:
                continue
            try:
                frame_type, payload = read_any_frame(sock)
            except (ConnectionError, OSError):
                disconnected = True
                print("[INFO] 连接断开（踢除/重置/对端关闭）")
                break
            if frame_type != FRAME_TYPE_JSON:
                continue
            msg = json.loads(payload.decode("utf-8"))
            kind = msg.get("type")
            if kind == "ping":
                sock.sendall(pack_json({"type": "pong", "t": msg.get("t")}))
            elif kind == "state":
                print(f"[STATE] {json.dumps(msg.get('state'), ensure_ascii=False)}")
            elif kind == "bye":
                disconnected = True
                print(f"[INFO] 收到 bye：{msg.get('reason')}")
                break
        if not disconnected:
            sock.sendall(pack_json({"type": "bye", "reason": "hold 验证结束"}))
    if args.expect_disconnect:
        assert disconnected, "期望保持期内断开（踢除/重置），实际全程在线"
        print("[PASS] 保持期内发生断开（踢除/重置生效）")
    else:
        print(f"[PASS] hold 结束（{'已断开' if disconnected else '全程在线'}）")


def connect_welcome_retry(host: str, port: int, token: str, device_name: str, retries: int):
    """建连接 + hello + welcome 整体重试（冷启动兜底）；返回 (sock, welcome)。

    adb forward 在设备端口未监听时仍接受宿主机连接随即关闭（EOF），故重试须覆盖握手全程，
    仅重试 connect() 会在冷启动首次 EOF 即失败。retries=0 即单次。
    """
    last_exc = None
    for _ in range(max(1, retries)):
        sock = None
        try:
            sock = connect(host, port)
            sock.sendall(hello_frame(token, device_name))
            welcome = read_frame(sock)
            check_welcome(welcome)
            return sock, welcome
        except (ConnectionError, OSError, AssertionError) as exc:
            last_exc = exc
            if sock is not None:
                sock.close()
            time.sleep(0.5)
    raise ConnectionError(f"连接握手失败（重试 {retries} 次）：{last_exc}")


def jpeg_dimensions(data: bytes):
    """解析 JPEG SOF 段取宽高（纯 stdlib，验证 1280×720 截屏规格）；非 JPEG 返回 None"""
    if data[:2] != b"\xff\xd8":
        return None
    index = 2
    total = len(data)
    while index + 4 <= total:
        if data[index] != 0xFF:
            index += 1
            continue
        marker = data[index + 1]
        # SOF0/1/2/3：长度(2) + 精度(1) + 高(2) + 宽(2)
        if marker in (0xC0, 0xC1, 0xC2, 0xC3):
            height = struct.unpack(">H", data[index + 5:index + 7])[0]
            width = struct.unpack(">H", data[index + 7:index + 9])[0]
            return width, height
        # 无载荷段（SOI/TEM/RSTn）跳过 2 字节
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            index += 2
            continue
        seg_len = struct.unpack(">H", data[index + 2:index + 4])[0]
        index += 2 + seg_len
    return None


def read_any_frame(sock: socket.socket):
    """读一帧（阻塞模式，select 判可读后调用）：返回 (类型, 载荷)"""
    header = recv_exact(sock, 5)
    frame_type, length = struct.unpack(">BI", header)
    payload = recv_exact(sock, length)
    return frame_type, payload


def collect_frames(sock: socket.socket, seconds: float, send_lock: threading.Lock, poke_every: float = None):
    """收帧 seconds 秒：统计 JPEG 时间戳/字节、应答 ping；poke_every 非空则后台线程周期发 poke 指令。

    返回 (jpeg 时间戳列表, jpeg 总字节, ping 数, 首帧宽高)。select 判可读 + 阻塞读整帧防半帧超时失步；
    发送经 send_lock 收口（后台 poke 线程与主线程 pong 并发写同一 socket 防帧交错）。
    """
    jpeg_ts = []
    jpeg_bytes = 0
    pings = 0
    pongs = 0
    first_dims = None
    stop_sender = threading.Event()
    sender = None
    if poke_every is not None:
        def send_pokes():
            while not stop_sender.is_set():
                try:
                    with send_lock:
                        sock.sendall(pack_json({"type": "play", "action": "task3-poke"}))
                except OSError:
                    return
                stop_sender.wait(poke_every)
        sender = threading.Thread(target=send_pokes, daemon=True)
        sender.start()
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
                    pings += 1
                    with send_lock:
                        sock.sendall(pack_json({"type": "pong", "t": msg.get("t")}))
                elif msg.get("type") == "pong":
                    pongs += 1
    finally:
        stop_sender.set()
        if sender is not None:
            sender.join(timeout=1.0)
    return jpeg_ts, jpeg_bytes, pings, pongs, first_dims


def fps_of(timestamps: list) -> float:
    """区间法帧率：(n-1)/(末-首)，排除边界效应；不足 2 帧返回 0"""
    if len(timestamps) < 2:
        return 0.0
    span = timestamps[-1] - timestamps[0]
    return (len(timestamps) - 1) / span if span > 0 else 0.0


def send_json_locked(sock: socket.socket, send_lock: threading.Lock, obj: dict) -> None:
    """持锁发一条 JSON 消息帧"""
    with send_lock:
        sock.sendall(pack_json(obj))


def mode_frames(args) -> None:
    """Task 3 截屏矩阵：静默≈2fps / 周期 poke≈10fps / 播放态≤2fps / active:false 帧停连接活 / 恢复"""
    send_lock = threading.Lock()
    phase_s = args.phase_seconds
    sock, _welcome = connect_welcome_retry(
        args.host, args.port, args.token, args.device_name, args.connect_retries
    )
    with sock:
        print("[PASS] welcome（截屏矩阵开始）")
        # 开门：首个活跃客户端 → 截屏循环启动（D13）
        send_json_locked(sock, send_lock, {"type": "active", "active": True})

        # 态 1：静默心跳 ≈2fps（无 poke）
        ts, nbytes, pings, pongs, dims = collect_frames(sock, phase_s, send_lock)
        fps = fps_of(ts)
        assert dims == (CAPTURE_WIDTH, CAPTURE_HEIGHT), f"首帧宽高应为 {CAPTURE_WIDTH}x{CAPTURE_HEIGHT}，实收 {dims}"
        assert 1.5 <= fps <= 2.6, f"静默帧率应≈2fps，实收 {fps:.2f}（{len(ts)} 帧）"
        print(f"[PASS] 静默心跳：{len(ts)} 帧 / {fps:.2f}fps / 均 {nbytes // max(1, len(ts))}B / 首帧 {dims}")

        # 态 2：周期 poke ≈10fps（150ms 一 poke 持续续期爆发窗口）
        ts, nbytes, pings, pongs, dims = collect_frames(sock, phase_s, send_lock, poke_every=POKE_INTERVAL_S)
        fps = fps_of(ts)
        assert 8.5 <= fps <= 11.5, f"周期 poke 帧率应≈10fps，实收 {fps:.2f}（{len(ts)} 帧）"
        print(f"[PASS] 周期 poke：{len(ts)} 帧 / {fps:.2f}fps / 均 {nbytes // max(1, len(ts))}B")

        # 态 3：播放态 ≤2fps（setPlaybackActive(true) 后仍周期 poke，验证上限压住爆发）
        send_json_locked(sock, send_lock, {"type": "play", "action": "task3-playback", "value": True})
        ts, nbytes, pings, pongs, dims = collect_frames(sock, phase_s, send_lock, poke_every=POKE_INTERVAL_S)
        fps = fps_of(ts)
        assert 1.0 <= fps <= 2.6, f"播放态帧率应≤2fps，实收 {fps:.2f}（{len(ts)} 帧）"
        print(f"[PASS] 播放态上限：{len(ts)} 帧 / {fps:.2f}fps（poke 压力下仍≤2fps）")
        send_json_locked(sock, send_lock, {"type": "play", "action": "task3-playback", "value": False})

        # 态 4：末个活跃客户端 active:false → 帧停、连接活（主动 ping 收 pong 确定性验证）
        send_json_locked(sock, send_lock, {"type": "active", "active": False})
        send_json_locked(sock, send_lock, {"type": "ping", "t": 123})
        ts, nbytes, pings, pongs, dims = collect_frames(sock, args.gate_seconds, send_lock)
        assert len(ts) == 0, f"active:false 后应停帧，实收 {len(ts)} 帧"
        assert pongs >= 1, f"active:false 后连接应保持（ping→pong≥1），实收 {pongs}"
        print(f"[PASS] 门控关闭：{args.gate_seconds}s 零帧 / pong={pongs}（连接活）")

        # 态 5：active:true 恢复 → 帧再来
        send_json_locked(sock, send_lock, {"type": "active", "active": True})
        ts, nbytes, pings, pongs, dims = collect_frames(sock, args.gate_seconds, send_lock)
        assert len(ts) >= 1, f"active:true 后应恢复截屏，实收 {len(ts)} 帧"
        print(f"[PASS] 门控恢复：{len(ts)} 帧 / {fps_of(ts):.2f}fps")

        send_json_locked(sock, send_lock, {"type": "bye", "reason": "截屏验证结束"})
    print("[PASS] Task 3 截屏矩阵 5 项全过")


def main() -> int:
    parser = argparse.ArgumentParser(description="expo-remote-host TV 被控端验证客户端")
    parser.add_argument("--host", default="127.0.0.1", help="目标地址（AVD 经 adb forward 打 127.0.0.1）")
    parser.add_argument("--port", type=int, default=19655, help="目标端口（默认 19655）")
    parser.add_argument("--token", required=True, help="hello 鉴权 token")
    parser.add_argument("--device-name", default="测试手机", help="hello.deviceName")
    parser.add_argument("--bad-frame", action="store_true", help="矩阵 3：超大帧断开 + 服务存活复验")
    parser.add_argument("--expect-auth", action="store_true", help="矩阵 2：期望 error AUTH 断开")
    parser.add_argument("--expect-version", action="store_true", help="附加：期望 error VERSION 断开")
    parser.add_argument("--clients", type=int, default=1, help="并发客户端数（2=矩阵 4，5=矩阵 5）")
    parser.add_argument("--frames", action="store_true", help="Task 3：截屏三态 + 门控矩阵（需 TV 临时 JS 触发）")
    parser.add_argument("--connect-retries", type=int, default=0, help="拒连重试次数（冷启动服务未就绪兜底，每次 0.5s）")
    parser.add_argument("--phase-seconds", type=float, default=6.0, help="截屏矩阵每态采样秒数（默认 6）")
    parser.add_argument("--gate-seconds", type=float, default=3.0, help="门控关闭/恢复采样秒数（默认 3）")
    parser.add_argument("--tap", help="Task 4：点按注入，归一化坐标 X,Y（0..1）")
    parser.add_argument("--swipe", choices=["up", "down", "left", "right"], help="Task 4：滑动注入（D-pad 方向）")
    parser.add_argument("--back", action="store_true", help="Task 4：返回键注入（KEYCODE_BACK）")
    parser.add_argument("--concurrent-tap", help="Task 4 矩阵⑤：双客户端并发 tap X,Y（不崩复验）")
    parser.add_argument("--taps", type=int, default=20, help="并发 tap 每客户端连发次数（默认 20）")
    parser.add_argument("--repeat", type=int, default=1, help="单注入连发次数（back×2 等层级序列，默认 1）")
    parser.add_argument("--settle", type=float, default=0.6, help="注入后等待主线程处理秒数（默认 0.6）")
    parser.add_argument("--hold", type=float, default=0, help="Task 5：连接后在线保持秒数（设备列表/踢除/重置验证）")
    parser.add_argument("--expect-disconnect", action="store_true", help="Task 5：断言 hold 期内发生断开（踢除/重置）")
    args = parser.parse_args()
    # 注入模式互斥校验（--tap/--swipe/--back/--concurrent-tap 至多一个）
    inject_modes = sum(bool(m) for m in (args.tap, args.swipe, args.back, args.concurrent_tap))
    if inject_modes > 1:
        parser.error("--tap/--swipe/--back/--concurrent-tap 互斥，至多指定一个")
    started = time.monotonic()
    try:
        if args.concurrent_tap:
            mode_concurrent_tap(args)
        elif args.hold > 0:
            mode_hold(args)
        elif args.tap or args.swipe or args.back:
            mode_inject(args)
        elif args.frames:
            mode_frames(args)
        elif args.expect_auth:
            mode_expect_error(args, "AUTH")
        elif args.expect_version:
            mode_expect_error(args, "VERSION")
        elif args.bad_frame:
            mode_bad_frame(args)
        elif args.clients > 1:
            mode_concurrent(args)
        else:
            mode_single(args)
    except (AssertionError, ConnectionError, OSError, TimeoutError) as exc:
        print(f"[FAIL] {exc}")
        return 1
    print(f"总耗时 {time.monotonic() - started:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())