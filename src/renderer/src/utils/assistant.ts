import { tr } from './i18n'

export function assistantRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
}

export function assistantError(error: string): string {
  switch (error) {
    case 'address': return tr('请核对内网服务地址与接口类型')
    case 'network': return tr('无法连接模型服务，请检查网卡和服务地址')
    case 'model': return tr('找不到模型或接口，请核对模型 ID 和请求路径')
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
