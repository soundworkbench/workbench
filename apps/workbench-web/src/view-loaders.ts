import { lazy } from 'react';

const loadDesignStudioRoute = () => import('./views/DesignStudioRoute');

const loaders = {
  hub: () => import('./views/HubView'),
  planning: () => import('./views/PlanningView'),
  insights: () => import('./views/InsightsView'),
  rd: () => import('./views/RdView'),
  platform: () => import('./views/PlatformView'),
  design: loadDesignStudioRoute,
  components: loadDesignStudioRoute,
  qms: () => import('./views/QmsView'),
  crm: () => import('./views/CrmView'),
  blueprint: () => import('./views/BlueprintView'),
};

export function preloadView(domainId: string) {
  if (Object.hasOwn(loaders, domainId)) return loaders[domainId as keyof typeof loaders]();
}

export const HubView = lazy(loaders.hub);
export const PlanningView = lazy(loaders.planning);
export const InsightsView = lazy(loaders.insights);
export const RdView = lazy(loaders.rd);
export const PlatformView = lazy(loaders.platform);
export const DesignStudioRoute = lazy(loaders.design);
export const DesignShowcaseRoute = DesignStudioRoute;
export const QmsView = lazy(loaders.qms);
export const CrmView = lazy(loaders.crm);
export const BlueprintView = lazy(loaders.blueprint);
