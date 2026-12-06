import type {
  Goal,
  GoalDeleteResponse,
  GoalSaveRequest,
  GoalSaveResponse,
  Id,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { updateFinance } from '../../data/store';

/** Planning's writes: goals, through PUT and DELETE /v1/goals/:id. */

export function putGoal(id: Id, body: GoalSaveRequest): Promise<GoalSaveResponse> {
  return api<GoalSaveResponse>('PUT', `/v1/goals/${encodeURIComponent(id)}`, body);
}

export function removeGoal(id: Id): Promise<GoalDeleteResponse> {
  return api<GoalDeleteResponse>('DELETE', `/v1/goals/${encodeURIComponent(id)}`);
}

/** Puts a goal into the data on screen, in place of one with the same id. */
export function putGoalInData(goal: Goal): void {
  updateFinance((d) => ({
    ...d,
    goals: d.goals.some((g) => g.id === goal.id)
      ? d.goals.map((g) => (g.id === goal.id ? goal : g))
      : [...d.goals, goal],
  }));
}

export function dropGoalFromData(id: Id): void {
  updateFinance((d) => ({ ...d, goals: d.goals.filter((g) => g.id !== id) }));
}
