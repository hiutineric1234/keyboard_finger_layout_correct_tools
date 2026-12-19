/** Live setup hints based on observable tracking health, not image guesses. */
export function cameraGuidance({ running, modelReady, calibrated, hands = [], fps = 0, ageMs = 0, zoom = 1 }) {
  if (!running) return { state: 'idle', text: 'Keys are read directly from your keyboard. Start the camera to check which finger you use.' };
  if (!modelReady) return { state: 'idle', text: 'Loading hand tracking…' };
  if (ageMs > 500) return { state: 'warn', text: 'Camera feed is delayed or frozen. Check the connection; try USB for a phone webcam.' };
  if (hands.length === 0) return { state: 'warn', text: `No hands tracked. ${zoom >= 2 ? 'Reduce Zoom first. ' : ''}Raise the camera to show both full palms, wrists and all fingertips; add even lighting.` };
  const clipped = hands.some((h) => h.landmarks?.some((p) => p.x < 0.025 || p.x > 0.975 || p.y < 0.025 || p.y > 0.975));
  if (clipped) return { state: 'warn', text: 'A hand reaches the edge of the picture. Zoom out or raise the camera so wrists and fingertips stay inside the frame.' };
  if (hands.length < 2) return { state: 'warn', text: 'Only one hand tracked. Keep both hands visible to establish left/right identity and check all fingers.' };
  if (!calibrated) return { state: 'warn', text: 'Check the grid before finger scoring. Use Click 4 Corners on Q, P, /, Z for an angled view, or confirm Grid aligned.' };
  if (fps < 20) return { state: 'warn', text: `Only ${fps} tracking fps. Type slowly, improve lighting, and reduce phone/webcam effects or connection delay.` };
  return { state: 'ok', text: 'Both hands tracked. Check colored finger labels and key centers. If feedback trails your presses, adjust Camera delay; uncertain fingers stay unverified.' };
}
