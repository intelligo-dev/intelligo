/**
 * A turn whose runtime may answer with another model than the one the
 * turn began on — a fallback it switches to. Admission holds for the
 * dearest of the models the agent declared, and the turn settles as the
 * one the runtime says answered.
 */

import {
  UnknownModelError,
  estimateWorstCaseCost,
  isModelRegistered,
  type Workload,
} from "@intelligo-dev/executions/pricing";

/**
 * The model to hold for: of the turn's own and the agent's declared
 * fallbacks, the one whose worst case for `workload` is the largest, so
 * the hold covers whichever answers. A fallback with no registered
 * price is passed over, as it cannot be settled either; an unpriced
 * turn model is returned as it is, for admission to refuse.
 */
export function dearestModel(
  modelId: string,
  fallbacks: readonly string[] | undefined,
  workload: Workload
): string {
  const worstCase = (id: string): number | null => {
    try {
      return estimateWorstCaseCost(id, workload).amount;
    } catch (error) {
      if (error instanceof UnknownModelError) return null;
      throw error;
    }
  };
  let dearest = modelId;
  let cost = worstCase(modelId);
  if (cost === null) return modelId;
  for (const id of fallbacks ?? []) {
    const other = worstCase(id);
    if (other !== null && other > cost) {
      dearest = id;
      cost = other;
    }
  }
  return dearest;
}

/**
 * The model a turn is settled as: the one the runtime named, when it is
 * one of the agent's declared fallbacks and has a registered price, and
 * the turn's own otherwise. `ignored` is a name that was not taken:
 * nothing was held for a model the agent did not declare.
 */
export function answeringModel(
  modelId: string,
  named: unknown,
  fallbacks: readonly string[] | undefined
): { modelId: string; ignored?: unknown } {
  if (named === undefined || named === modelId) return { modelId };
  if (
    typeof named === "string" &&
    (fallbacks ?? []).includes(named) &&
    isModelRegistered(named)
  ) {
    return { modelId: named };
  }
  return { modelId, ignored: named };
}
