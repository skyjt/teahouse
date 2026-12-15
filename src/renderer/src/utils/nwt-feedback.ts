import type { NwtResult } from '../../../shared/nwt'

export const nwtErrors: Record<Exclude<NwtResult, 'ok'>, string> = {
  'client-running': '本机已在运行内网通。请完全退出内网通后重新检测。',
  'udp-9011-busy': 'UDP 9011 已被占用。请关闭占用它的程序后重新检测。',
  'udp-9012-busy': 'UDP 9012 已被占用。请关闭占用它的程序后重新检测。',
  'udp-2425-busy': 'UDP 2425 已被占用。请关闭占用它的程序后重新检测。',
  'tcp-2425-busy': 'TCP 2425 已被占用。请关闭占用它的程序后重新检测。',
  'native-ports-busy': 'UDP 9011 或 UDP 9012 已被占用。请关闭占用它们的程序后重新检测。',
  'check-unavailable': '无法检查本机客户端或端口。内网通兼容保持关闭，请重新检测。',
  'compat-start-failed': '兼容服务未能启动。普通聊天不受影响，可稍后重试。',
  'compat-save-failed': '设置未能保存，请检查配置目录后重试。',
  'group-unavailable': '请填写群名，并选择 1 至 32 名支持群聊的在线内网通联系人。',
  'group-limit': '内网通群数量已达上限。',
  'partial-group': '消息只向部分群成员发出。',
  'peer-unreachable': '未能连接这位联系人，请确认对方在线后重试。',
  'members-offline': '其他群成员均离线，消息仍在输入框中。',
  'rate-limited': '震动发送过于频繁，请稍后再试。',
  'native-only': '已发现内网通设备，尚未收到飞鸽/飞秋互通应答。请检查对方的互通设置。',
  'file-port-busy': '发送附件需要使用 TCP 2425，该端口已被占用。',
  'image-unavailable': '请选择不超过 32 MiB 且可预览的图片。',
  'directory-unsupported': '内网通会话暂不支持发送文件夹，请选择文件。',
  'direct-unavailable': '暂时无法直接发送，对方仍可手动接收。',
  'file-unavailable': '无法读取或发送所选文件。', 'offer-limit': '等待领取的附件已达上限，请稍后再试。',
  'invalid-target': '请输入对端电脑的单播 IPv4 地址。', 'too-many': '最多可添加 32 个测试地址。',
  disabled: '请先开启兼容模式。', 'invalid-text': '请输入 1 至 4096 字节的文字。',
  encoding: '对端使用 GBK。请移除无法编码的字符后再发送。', network: '网络操作失败，请检查监听状态和对端地址。'
}
