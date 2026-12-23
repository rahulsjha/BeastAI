// Open the SYSTEM DEFAULT microphone. Without naming it, Chrome may pick the
// first input device, which on many Macs is a virtual one (silence).
export async function getDefaultMic(extra: MediaTrackConstraints = {}): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...extra, deviceId: { exact: "default" } } });
  } catch (e: any) {
    if (!notThere(e)) throw e;
    return navigator.mediaDevices.getUserMedia({ audio: extra });
  }
}

const notThere = (e: any) => e?.name === "OverconstrainedError" || e?.name === "NotFoundError";

/**
 * Opens the microphone chosen in settings, or the default one if it isn't there.
 * The desktop app saves the device's name rather than a browser device id, and ids
 * can change, so the choice is matched by id or by name.
 */
export async function openMic(
  chosen: { id?: string; name?: string } | null | undefined,
  extra: MediaTrackConstraints = {}
): Promise<MediaStream> {
  const { id, name } = chosen ?? {};
  if (!id || id === "default") return getDefaultMic(extra);
  // Chrome adds the connection to the name: "MacBook Air Microphone (Built-in)".
  const isChosen = (label: string) => !!name && !!label && (label === name || label.startsWith(name + " ("));
  const openChosen = async (): Promise<MediaStream | null> => {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId);
    const found = devices.find((d) => d.deviceId === id) ?? devices.find((d) => isChosen(d.label));
    if (!found) return null;
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...extra, deviceId: { exact: found.deviceId } } });
    } catch (e) {
      if (notThere(e)) return null;
      throw e;
    }
  };
  const stream = await openChosen();
  if (stream) return stream;
  // Names can be hidden until a microphone is open: open the default, then look again.
  const fallback = await getDefaultMic(extra);
  if (isChosen(fallback.getAudioTracks()[0]?.label ?? "")) return fallback;
  const second = await openChosen().catch(() => null);
  if (!second) return fallback;
  fallback.getTracks().forEach((t) => t.stop());
  return second;
}
