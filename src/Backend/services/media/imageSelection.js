// Existing photos and pending files share the same slots. Never pass zero
// to a native picker (PHPicker interprets zero as unlimited).
export function imageSelection(limit, used = 0, busy = false) {
  const remaining = Math.max(0, limit - used);
  return {
    multiple: remaining > 1,
    disabled: busy || remaining === 0,
    onClickCapture(event) {
      if (busy || !remaining) {
        event.preventDefault();
        return;
      }
      if (remaining > 1) {
        // Read once by the Android WebChromeClient or the iOS open panel.
        window.ktPhotoSelection = { remaining, expires: Date.now() + 2500 };
        window.webkit?.messageHandlers?.ktVideoPick?.postMessage({ photoLimit: remaining });
      }
    },
    // Web file inputs have no maximum attribute. Restrict the FileList
    // before React's change handlers create previews or upload anything.
    onChangeCapture(event) {
      const input = event.currentTarget;
      if (input.files.length <= remaining && !busy) return;
      if (!busy && remaining && typeof DataTransfer === "function") {
        try {
          const transfer = new DataTransfer();
          for (const file of Array.from(input.files).slice(0, remaining)) transfer.items.add(file);
          input.files = transfer.files;
          if (input.files.length <= remaining) return;
        } catch {
          // Some browsers do not support assigning a new FileList.
        }
      }
      input.value = "";
      event.stopPropagation();
    },
  };
}
