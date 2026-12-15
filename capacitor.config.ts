import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.verlan.camera',
  appName: 'VERLAN',
  webDir: 'dist',
  bundledWebRuntime: false,
  backgroundColor: '#050507',
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
