export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly nodeEnv: string;
}

export const APP_VERSION = "0.3.0";

export const appConfig: AppConfig = Object.freeze({
  host: "127.0.0.1",
  port: 3000,
  nodeEnv: "development",
});
