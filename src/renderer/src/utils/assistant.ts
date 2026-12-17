import { tr } from './i18n'

export function assistantRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
}

export function assistantError(error: string, status?: number): string {
  if (!status) return assistantErrorText(error)
  const prefix = 'HTTP ' + status + ' · '
  if (status >= 300 && status < 400) return prefix + tr('服务要求重定向，请直接填写最终地址。')
  if (status === 403) return prefix + tr('服务拒绝访问，请检查密钥权限和访问白名单。')
  if (status === 404 && error !== 'model') return prefix + tr('未找到接口，请核对服务地址和接口类型。')
  if (status === 405) return prefix + tr('接口不支持此请求方式，请核对接口类型。')
  if (status === 413) return prefix + tr('请求内容过长，请缩短后重试。')
  if (status >= 500 && error !== 'timeout') return prefix + tr('模型服务或网关出错，请联系服务管理员。')
  return prefix + assistantErrorText(error)
}

function assistantErrorText(error: string): string {
  switch (error) {
    case 'address': return tr('请核对服务地址和接口路径')
    case 'trust': return tr('请勾选「信任此地址」')
    case 'blocked': return tr('此 IP 不可用，请更换服务地址。')
    case 'dnsScope': return tr('无法通过此域名连接，请直接填写服务的 IPv4 地址。')
    case 'dns': return tr('无法解析服务域名，请检查域名或 DNS 设置。')
    case 'adapter': return tr('所选网卡无法连接该地址，请在网络设置中检查网卡。')
    case 'refused': return tr('连接被拒绝，请检查端口和模型服务是否已启动。')
    case 'unreachable': return tr('网络不可达，请检查网络连接和路由。')
    case 'tls': return tr('安全连接失败，请检查 HTTPS 协议和证书。')
    case 'reset': return tr('服务中断了连接，请检查服务状态和 HTTP 或 HTTPS 协议。')
    case 'reasoning': return tr('服务不支持当前思考参数，请改用「跟随模型」。')
    case 'network': return tr('无法连接模型服务，请检查网卡和服务地址')
    case 'model': return tr('模型不可用，请检查模型 ID 和访问权限。')
    case 'parameters': return tr('请核对接口、思考程度和模型参数')
    case 'rate': return tr('请求过于频繁，请稍后重试')
    case 'timeout': return tr('模型服务响应超时')
    case 'cancelled': return tr('请求已停止')
    case 'incomplete': return tr('模型未能完整回答，请重试')
    case 'format': return tr('模型返回的内容无法使用，请核对接口或重试')
    case 'storage': return tr('助手设置未能保存，请检查本机存储')
    case 'auth': return tr('请检查或重新填写 API 密钥')
    case 'stale': return tr('设置或消息已变化，请重新操作')
    case 'empty': return tr('范围内没有可用的文字消息')
    case 'excluded': return tr('已排除此会话')
    case 'disabled': return tr('请先配置并启用个人助手')
    case 'busy': return tr('助手正在处理其他请求，请稍后重试')
    default: return tr('模型服务暂不可用，请稍后重试')
  }
}
