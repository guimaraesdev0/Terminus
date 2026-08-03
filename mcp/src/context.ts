import { TerminusMcpConfig } from './config.js';
import { TerminusProjectService } from './services/project-service.js';
import { RuntimeService } from './services/runtime-service.js';

export interface TerminusMcpContext {
  config: TerminusMcpConfig;
  services: {
    project: TerminusProjectService;
    runtime: RuntimeService;
  };
}

export function createContext(config: TerminusMcpConfig): TerminusMcpContext {
  return {
    config,
    services: {
      project: new TerminusProjectService(config),
      runtime: new RuntimeService()
    }
  };
}
