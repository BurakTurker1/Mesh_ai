const VITE_REACT_PREAMBLE_HASH = "'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk='";

export function buildContentSecurityPolicy(isDev: boolean): string {
  if (isDev) {
    return `default-src 'self' file: data: blob:; script-src 'self' ${VITE_REACT_PREAMBLE_HASH}; style-src 'self' 'unsafe-inline'; img-src 'self' file: data: blob:; connect-src 'self' http://127.0.0.1:5173 ws://127.0.0.1:5173; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  }
  return "default-src 'self' file: data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' file: data: blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
}

export { VITE_REACT_PREAMBLE_HASH };
