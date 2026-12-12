// Labels drawn over the 3D view (HTML) would swallow the scroll wheel: hand it to the 3D canvas, so zooming works
// with the pointer over a label too. The label itself stays clickable.
export function passWheel(e) {
  const canvas = e.currentTarget.ownerDocument.querySelector('canvas');
  if (canvas) canvas.dispatchEvent(new WheelEvent('wheel', e.nativeEvent));
}
