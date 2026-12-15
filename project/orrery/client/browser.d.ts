declare const AFRAME: { THREE: any };
interface Navigator {
  xr?: {
    isSessionSupported(mode: "immersive-vr"): Promise<boolean>;
    requestSession(mode: "immersive-vr", options: { optionalFeatures: string[] }): Promise<{
      end(): Promise<void>;
    }>;
  };
}
interface Window {
  webkitAudioContext?: typeof AudioContext;
}
