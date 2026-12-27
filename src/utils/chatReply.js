// What a bridge reply means for a pending request. Shared by the main chat
// frame (panel/chat.js) and the second chat Ideas and Claude Code's jobs run
// in (panel/sidechat.js).

// An error with what kind it is, so whoever shows it can offer the right way on:
// stopped, closed, signin, limit, unsent, silent, unreadable, site
export function chatError(text, kind = '') {
  return Object.assign(new Error(text), { kind });
}

// Files the chat shows no sign of having taken
export function lostNote(names, chat) {
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `${chat} doesn't seem to have taken ${list}, so this answer may be written without ${names.length > 1 ? 'them' : 'it'}`;
}

// The error to reject a request with, or null when the reply isn't a failure.
// `name`: the chat it was asked in
export function replyFailure(data, name = 'the chat') {
  const site = String(data.message || 'an error').slice(0, 100);
  const fail = {
    ANSWER_CAPTURE_FAILED: [data.reason === 'no-messages' ? 'no answer in the chat yet' : 'could not read the answer'],
    ANSWER_WATCH_FAILED: ['answer reading is not supported on this model'],
    ANSWER_WATCH_NOT_SENT: [`${name} didn't take the message. Show the chat to see why`, 'unsent'],
    ANSWER_WATCH_NO_INPUT: data.signIn
      ? [`${name} asks you to sign in. Show the chat, sign in there, then ask again`, 'signin']
      : [`${name}'s message box wasn't found. Show the chat to see what it needs`, 'closed'],
    ANSWER_WATCH_LIMIT: [`${name} says: "${site}"`, 'limit'],
    ANSWER_WATCH_STALLED: [`no reply from ${name}. Show the chat to see what it says`, 'silent'],
    ANSWER_WATCH_TIMEOUT: [`no reply from ${name}. Show the chat to see what it says`, 'silent'],
    ANSWER_WATCH_UNREADABLE: [`${name} wrote something Yavar couldn't read. Show the chat to see it there`, 'unreadable'],
    IMAGE_FAILED: ['no picture appeared in the chat'],
    ANSWER_WATCH_ERROR: [`${name} showed "${site}"`, 'site']
  }[data.action];
  return fail ? chatError(...fail) : null;
}
