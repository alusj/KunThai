// Where a comments sheet goes when the finger lets go.
//
// The sheet is drawn at its full height and moved down with a transform:
// `y` is how far down it is (0 = full height). A part-height sheet rests at
// `rest` (the "part" stop, 0 when the sheet only has its full stop). `height`
// is the sheet's full height, `velocity` the finger's speed in px/ms
// (positive = down).
//
// The release is projected a little ahead with its speed, so a quick flick
// carries the sheet to the next stop the way a thrown sheet would.

const PROJECT_MS = 180;

export function chooseSheetStop({ y, velocity = 0, rest = 0, height }) {
  const projected = y + velocity * PROJECT_MS;
  const partHeight = Math.max(0, height - rest);
  // Close once the sheet is pulled well below where it rests: a third of what
  // shows, but never more than 160 px of finger travel.
  const closeAt = rest + Math.min(160, partHeight * 0.33);
  if (projected > closeAt) return "close";
  if (rest > 0 && projected > rest / 2) return "part";
  return "full";
}

// How far down the sheet rests at its part stop, or 0 when the part stop
// would be barely shorter than the full sheet (not worth a stop of its own).
export function partStopOffset({ sheetHeight, viewHeight, fraction }) {
  if (!fraction || fraction >= 1) return 0;
  const part = Math.max(360, Math.round(viewHeight * fraction));
  const offset = Math.round(sheetHeight - part);
  return offset >= 64 ? offset : 0;
}
