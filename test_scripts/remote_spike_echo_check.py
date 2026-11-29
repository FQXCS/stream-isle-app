# -*- coding: utf-8 -*-
"""镜像遥控 Task 0 spike 0.4 宿主机侧连通验证（throwaway 辅助脚本）。

向目标 host:port 发最简 HTTP GET，打印响应状态与 body。
TV AVD 的 echoServer(19655) 经 `adb -s <TV序列号> forward tcp:19655 tcp:19655`
到达宿主机；本脚本默认打宿主机 LAN IP（与手机 AVD 浏览器同路径）。

用法（python 一律 -I 运行）：
    python -I test_scripts/remote_spike_echo_check.py [host] [port]
默认 host=192.168.0.102 port=19655。
"""
import socket
import sys


def main() -> int:
    host = sys.argv[1] if len(sys.argv) > 1 else "192.168.0.102"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 19655
    request = (
        "GET / HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        "Connection: close\r\n"
        "\r\n"
    )
    with socket.create_connection((host, port), timeout=5) as sock:
        sock.sendall(request.encode("utf-8"))
        chunks = []
        while True:
            data = sock.recv(4096)
            if not data:
                break
            chunks.append(data)
    response = b"".join(chunks).decode("utf-8", errors="replace")
    print(f"目标 {host}:{port} 响应：")
    print(response)
    return 0 if "200" in response.splitlines()[0] and response.endswith("ok") else 1


if __name__ == "__main__":
    sys.exit(main())