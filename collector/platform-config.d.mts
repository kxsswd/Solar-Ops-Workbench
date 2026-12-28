export type MeterDefinition = {
  id: string;
  name: string;
  points: { id: string; name: string; deviceName: string }[];
};
export type PlatformConfig = {
  zhihuiUrl: string;
  weStations: MeterDefinition[];
  ginlongExclude: string[];
};
export function validatePlatformConfig(input: unknown): PlatformConfig;
