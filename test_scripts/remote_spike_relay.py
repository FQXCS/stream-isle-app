# -*- coding: utf-8 -*-
"""镜像遥控 Task 0 spike 0.4 宿主机 TCP 中继（throwaway 辅助脚本）。

背景（实测）：`adb forward tcp:19655 tcp:19655` 只绑 127.0.0.1，
手机 AVD 经宿主机 LAN IP:19655 直连会被拒绝（设计 §12 原方子在此环境不成立）。
本中继在 0.0.0.0:19656 监听，逐连接转发到 127.0.0.1:19655（adb forward → TV AVD），
使手机 AVD 浏览器经 http://192.168.0.102:19656 走真实 LAN IP 路径验证跨 AVD 互通。

用法（python 一律 -I 运行，后台常驻）：
    python -I test_scripts/remote_spike_relay.py [listen_port] [target_port]
默认 listen=19656 target=19655。Ctrl+C 退出。
"""
import socket
import socketserver
import sys
import threading

LISTEN_PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 19656
TARGET_PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 19655
TARGET_HOST = "127.0.0.1"
BUFFER_BYTES = 8192


def pump(src: socket.socket, dst: socket.socket) -> None:
    """单向搬运字节直到对端关闭"""
    try:
        while True:
            data = src.recv(BUFFER_BYTES)
            if not data:
                break
            dst.sendall(data)
    except OSError:
        pass
    finally:
        try:
            dst.shutdown(socket.SHUT_WR)
        except OSError:
            pass


class RelayHandler(socketserver.BaseRequestHandler):
    """每连接双向泵：client <-> adb forward 监听"""

    def handle(self) -> None:
        client = self.request
        try:
            upstream = socket.create_connection((TARGET_HOST, TARGET_PORT), timeout=5)
        except OSError as exc:
            print(f"上游连接失败：{exc}", flush=True)
            client.close()
            return
        t1 = threading.Thread(target=pump, args=(client, upstream), daemon=True)
        t2 = threading.Thread(target=pump, args=(upstream, client), daemon=True)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        upstream.close()
        client.close()


class RelayServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> int:
    with RelayServer(("0.0.0.0", LISTEN_PORT), RelayHandler) as server:
        print(f"中继监听 0.0.0.0:{LISTEN_PORT} → {TARGET_HOST}:{TARGET_PORT}", flush=True)
        server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())