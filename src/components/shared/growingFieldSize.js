// Sizing for the message box that grows with what is typed (GrowingMessageField).

export const GROW_MAX_LINES = 5;

/**
 * The box's height for its text: never shorter than one line (`minHeight`),
 * and never taller than `maxLines` lines, after which the text scrolls inside.
 * `contentHeight` is the text's height including the box's padding.
 */
export function growingFieldHeight({ contentHeight, lineHeight, padding, border, minHeight = 0, maxLines = GROW_MAX_LINES }) {
  const line = lineHeight > 0 ? lineHeight : 20;
  const ceiling = Math.round(padding + border + line * maxLines);
  const floor = Math.max(Math.round(minHeight), Math.round(padding + border + line));
  const wanted = Math.round((contentHeight || 0) + border);
  return {
    height: Math.max(floor, Math.min(ceiling, wanted)),
    scrolls: wanted > ceiling + 1,
  };
}

/** Whether a scrolled list is showing its end (the newest message). */
export function isAtEnd({ scrollTop, clientHeight, scrollHeight }, slack = 24) {
  return scrollTop + clientHeight >= scrollHeight - slack;
}
