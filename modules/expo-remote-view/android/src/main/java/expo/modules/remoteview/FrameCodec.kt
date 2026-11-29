package expo.modules.remoteview

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

/**
 * 长度前缀帧编解码（遥控设计 §5.1）：[1B 类型][4B 大端长度][payload]。
 * 【同步义务】本文件为 modules/expo-remote-host FrameCodec.kt 的同构独立副本（照双 patch 先例），
 * 帧格式改动须双仓同改（host 服务端 / view 客户端协议对端）。
 * 读侧长度超 MAX_FRAME_BYTES 立即抛 IOException，由读线程断开连接（防 OOM）；
 * 写侧供 hello/心跳/touch/active/bye 共用，输出流线程安全由调用方（RemoteTcpClient 写锁）保证。
 */
object FrameCodec {
  /**
   * 读取一帧。
   * @param input 缓冲输入流（soTimeout 由客户端设置，超时抛 SocketTimeoutException）
   * @return 类型 to 载荷；对端在帧边界干净关闭时返回 null
   * @throws IOException 帧中途 EOF / 长度越界（含超 1MB 上限）
   */
  fun readFrame(input: InputStream): Pair<Int, ByteArray>? {
    val type = input.read()
    if (type == -1) {
      // 帧边界 EOF：对端正常关闭
      return null
    }
    val lengthBytes = readFully(input, RemoteViewConstants.FRAME_LENGTH_BYTES)
      ?: throw IOException("帧头不完整（对端中途关闭）")
    val length = ((lengthBytes[0].toInt() and RemoteViewConstants.BYTE_MASK) shl RemoteViewConstants.LENGTH_SHIFT_24) or
      ((lengthBytes[1].toInt() and RemoteViewConstants.BYTE_MASK) shl RemoteViewConstants.LENGTH_SHIFT_16) or
      ((lengthBytes[2].toInt() and RemoteViewConstants.BYTE_MASK) shl RemoteViewConstants.LENGTH_SHIFT_8) or
      (lengthBytes[3].toInt() and RemoteViewConstants.BYTE_MASK)
    // 负值（恶意大长度）与超上限同口径：断开前先抛异常，不分配载荷缓冲
    if (length < 0 || length > RemoteViewConstants.MAX_FRAME_BYTES) {
      throw IOException("帧长度越界：$length 字节（上限 ${RemoteViewConstants.MAX_FRAME_BYTES}）")
    }
    val payload = readFully(input, length) ?: throw IOException("帧载荷不完整（对端中途关闭）")
    return type to payload
  }

  /**
   * 写入一帧（帧头 + 载荷 + flush）。
   * @param output 缓冲输出流（调用方持写锁）
   * @param type 帧类型（FRAME_TYPE_JSON / FRAME_TYPE_JPEG）
   * @param payload 载荷字节
   */
  fun writeFrame(output: OutputStream, type: Int, payload: ByteArray) {
    writeHeader(output, type, payload.size)
    output.write(payload)
    output.flush()
  }

  /**
   * 仅写帧头（1B 类型 + 4B 大端长度），载荷由调用方续写。
   * 与 host 同构保留（host 供截屏 JPEG 复用缓冲直写；客户端当前经 writeFrame 整体写出）。
   * @param output 缓冲输出流（调用方持写锁）
   * @param type 帧类型
   * @param length 载荷字节数
   */
  fun writeHeader(output: OutputStream, type: Int, length: Int) {
    val header = ByteArray(RemoteViewConstants.FRAME_HEADER_BYTES)
    header[0] = type.toByte()
    header[1] = (length ushr RemoteViewConstants.LENGTH_SHIFT_24).toByte()
    header[2] = (length ushr RemoteViewConstants.LENGTH_SHIFT_16).toByte()
    header[3] = (length ushr RemoteViewConstants.LENGTH_SHIFT_8).toByte()
    header[4] = length.toByte()
    output.write(header)
  }

  /** 精确读满 len 字节；中途 EOF 返回 null（len=0 返回空数组） */
  private fun readFully(input: InputStream, len: Int): ByteArray? {
    if (len == 0) {
      return ByteArray(0)
    }
    val buffer = ByteArray(len)
    var offset = 0
    while (offset < len) {
      val read = input.read(buffer, offset, len - offset)
      if (read == -1) {
        return null
      }
      offset += read
    }
    return buffer
  }
}
