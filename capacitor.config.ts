import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.craude.mobile",
  appName: "CRAude",
  webDir: "public",
  server: {
    androidScheme: "https"
  },
  ios: {
    contentInset: "automatic"
  }
};

export default config;
