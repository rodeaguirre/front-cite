export interface OverlayConfig {
  /** Name of the CDP binding that exists only in the isolated world. */
  binding: string;
  /** Global function name, in the isolated world, the engine calls to talk to the overlay. */
  receiver: string;
  allowedOrigins: string[];
  holdMs: number;
  /** "es" or "en"; defaults to the browser language. */
  lang?: "es" | "en";
}
export declare function buildOverlayScript(config: OverlayConfig): string;
export declare const OVERLAY_ATTRIBUTE: string;
