// Minimal types for the one pngjs call the E2E suite makes (pngjs ships with
// `qrcode` but without type declarations).
declare module 'pngjs' {
    export const PNG: {
        sync: {
            read(buffer: Buffer): { width: number; height: number; data: Buffer }
        }
    }
}
