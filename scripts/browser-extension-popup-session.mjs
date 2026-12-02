// Toolbar popups appear as CDP targets but not as Playwright context.pages().
export async function popupSession(connection, targetId) {
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: false })
  let id = 0
  const pending = new Map()
  connection.on('Target.receivedMessageFromTarget', (event) => {
    if (event.sessionId !== sessionId) return
    const message = JSON.parse(event.message)
    pending.get(message.id)?.(message)
  })
  return (method, params = {}) => new Promise((resolve, reject) => {
    const commandId = ++id
    const timer = setTimeout(() => { pending.delete(commandId); reject(new Error(`${method} timed out`)) }, 5000)
    pending.set(commandId, (message) => {
      clearTimeout(timer)
      pending.delete(commandId)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
    })
    connection.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: commandId, method, params }) })
      .catch((error) => { clearTimeout(timer); pending.delete(commandId); reject(error) })
  })
}

