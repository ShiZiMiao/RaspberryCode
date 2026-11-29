import {
  ProviderConfigMap,
  ProviderTemplateMap,
  type ModelConfigRules,
} from "./config/index.js";

export interface ProviderSource<TSnapshot> {
  read(): Promise<TSnapshot>;
  onDidChange(listener: (reason: string) => void): () => void;
}

export interface ProviderConfigSnapshot {
  readonly revision: string;
  readonly raspberrycodeBuiltinRevision: string;
  readonly personalRevision: string;
  readonly raspberrycodeBuiltinProviders: ProviderConfigMap;
  readonly raspberrycodeBuiltinProviderTemplates: ProviderTemplateMap;
  readonly personalProviders: ProviderConfigMap;
  readonly raspberrycodeBuiltinModelRules: ModelConfigRules;
  readonly personalModels: ModelConfigRules;
  readonly personalProviderOrder?: readonly string[];
}
