export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly nodeEnv: string;
}

export const APP_VERSION = "0.4.0-rc.1";

export const appConfig: AppConfig = Object.freeze({
  host: "127.0.0.1",
  port: 3000,
  nodeEnv: "development",
});
