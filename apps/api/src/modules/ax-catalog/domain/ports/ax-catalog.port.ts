import type {
  AxInboundProduct,
  AxCatalogCommand,
  AxCatalogControl,
  AxCatalogResponse,
  AxCatalogSettings,
} from '@cdr/contracts';
import type { CatalogPlan, CatalogSnapshot, Template } from '../entities/catalog-plan';

export interface CatalogInput {
  records: { sku: string; claimed?: boolean; payload: AxInboundProduct; modifiedAt: Date | null }[];
  products: CatalogSnapshot[];
  templates: Template[];
}
export type Planner = (input: CatalogInput) => CatalogPlan[];
export const AX_CATALOG = Symbol('AX_CATALOG');
export interface AxCatalogPort {
  configure(command: AxCatalogSettings, actor: string): Promise<AxCatalogControl>;
  run(command: AxCatalogCommand, actor: string, plan: Planner): Promise<AxCatalogResponse>;
  next(plan: Planner): Promise<boolean>;
}
