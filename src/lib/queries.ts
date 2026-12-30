import "server-only";

/*
 * The one import path for the server's reads and the writes beside them.
 * Each area lives in a file of its own under ./queries, and nothing imports
 * those files directly, so a test that mocks this module reaches every one.
 */

export {
  type Tx,
  touchTasks,
  projectName,
  withProjectLock,
  withProjectLocks,
  type Ranked,
  rankedTask,
  rankNeighbour,
  neighbourRead,
  rankOnTheEnd,
} from "./queries/rank-locks";
export {
  agentProject,
  listProjects,
  listProjectsWithPulse,
  pulseBoards,
  listBoards,
  homeBoards,
  type ListBoard,
  type HomeBoards,
  chartBoards,
  type ProjectNow,
  listProjectsNow,
  createProject,
} from "./queries/projects";
export {
  toViewDTO,
  defaultGroupById,
  optionColumns,
  optionRows,
  propertyRows,
  projectToday,
  loadProperties,
  loadRawProperties,
  toOptionDTO,
} from "./queries/views";
export { liveTaskRows, archivedSql, archivedRead, taskNames } from "./queries/board";
export {
  projectLinks,
  parentLinks,
  waitingLinks,
  type TaskCard,
  taskCards,
  countPropertyValues,
  formerRows,
  loadBoard,
  loadQueueBoard,
  loadSettings,
  ACTIVITY_PAGE,
  loadActivityBefore,
} from "./queries/links";
export { loadTaskDetail, followsTask } from "./queries/task-detail";
export { sweepDeleted, loadDeletedTasks } from "./queries/drawer";
export {
  loadActivityFeed,
  taskProjectId,
  taskProjectIdEvenDeleted,
  propertyProjectId,
  archivedUnderOption,
  optionPropertyId,
  groupPropertyId,
  viewProjectId,
  checklistTaskId,
  commentRow,
} from "./queries/activity";
export { and, eq } from "drizzle-orm";
