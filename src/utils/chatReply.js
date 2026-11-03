// What a bridge reply means for a pending request: the error to reject with,
// or null. Shared by the main chat frame (panel/chat.js) and the second chat
// Ideas runs beside it (panel/sidechat.js).
export function replyFailure(data) {
  return {
    ANSWER_CAPTURE_FAILED: data.reason === 'no-messages' ? 'no answer in the chat yet' : 'could not read the answer',
    ANSWER_WATCH_FAILED: 'answer reading is not supported on this model',
    ANSWER_WATCH_NOT_SENT: "the chat didn't send the message (open the chat with 💬 and press send there)",
    ANSWER_WATCH_STALLED: 'no reply from the AI',
    ANSWER_WATCH_TIMEOUT: 'no reply from the AI',
    IMAGE_FAILED: 'no picture appeared in the chat',
    ANSWER_WATCH_ERROR: `the chat showed "${String(data.message || 'an error').slice(0, 100)}"`
  }[data.action] || null;
}
