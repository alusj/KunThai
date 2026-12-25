// Makes a recorded voice louder and more even: the microphone goes through a
// compressor (soft and loud words end up closer) and a gain stage before it
// is recorded. Anything the device can't do falls back to the plain mic.
const VOICE_GAIN = 2.2;

// Android goes into call mode as soon as echo cancelling is asked for: every
// sound channel is rebuilt when the microphone opens and again about a second
// after it closes, and a video behind the comments stands still each time. The
// phone is silent while it records (videos and voice notes stop), so there is
// no echo to cancel, and the microphone opens three times faster without it.
export function voiceConstraints(agent = typeof navigator === "undefined" ? "" : navigator.userAgent) {
  return {
    audio: {
      echoCancellation: !/Android/i.test(String(agent || "")),
      noiseSuppression: true,
      autoGainControl: true,
    },
  };
}

// Returns { stream, close }: record `stream`; call close() when done (it does
// not stop the microphone's own tracks).
export async function boostVoiceStream(micStream) {
  const plain = { stream: micStream, close: () => {} };
  const Context = typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;
  if (!Context || !micStream) return plain;

  let context;
  try {
    context = new Context();
    if (typeof context.createMediaStreamDestination !== "function") throw new Error("no stream destination");
    if (context.state === "suspended") await context.resume().catch(() => {});

    const source = context.createMediaStreamSource(micStream);
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -28;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.2;
    const gain = context.createGain();
    gain.gain.value = VOICE_GAIN;
    const destination = context.createMediaStreamDestination();
    source.connect(compressor).connect(gain).connect(destination);

    if (!destination.stream.getAudioTracks().length) throw new Error("no boosted track");
    return {
      stream: destination.stream,
      close: () => {
        destination.stream.getTracks().forEach((track) => track.stop());
        context.close().catch(() => {});
      },
    };
  } catch {
    context?.close?.().catch?.(() => {});
    return plain;
  }
}
