import { randomUUID } from "node:crypto";
import type { JsonObject } from "@tshop/shared";

const MAX_RETAINED_TASKS = 50;
const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

export type AdminTaskStatus = "queued" | "running" | "succeeded" | "failed";

export type AdminTaskKind =
  | "release_rehost"
  | "client_release_add"
  | "catalog_publish";

export interface AdminTaskEvent {
  seq: number;
  type: "status" | "progress" | "done" | "error";
  step: string;
  message: string;
  progress?: number;
  data?: JsonObject;
  timestamp: string;
}

export interface AdminTaskSummary {
  id: string;
  kind: AdminTaskKind;
  label: string;
  status: AdminTaskStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  error: string | null;
  result: JsonObject | null;
  lastEvent: AdminTaskEvent | null;
}

export interface TaskEmitter {
  progress: (
    step: string,
    message: string,
    options?: { progress?: number; data?: JsonObject },
  ) => void;
}

interface InternalTaskRecord {
  summary: AdminTaskSummary;
  events: Array<AdminTaskEvent>;
  subscribers: Set<(event: AdminTaskEvent) => void>;
}

export class AdminTaskRunner {
  private readonly tasks = new Map<string, InternalTaskRecord>();
  private readonly taskOrder: Array<string> = [];

  startTask(
    kind: AdminTaskKind,
    label: string,
    work: (emit: TaskEmitter) => Promise<JsonObject>,
  ): AdminTaskSummary {
    const id = `task_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const now = new Date().toISOString();

    const record: InternalTaskRecord = {
      summary: {
        id,
        kind,
        label,
        status: "running",
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        error: null,
        result: null,
        lastEvent: null,
      },
      events: [],
      subscribers: new Set(),
    };

    this.tasks.set(id, record);
    this.taskOrder.unshift(id);
    this.pruneOldTasks();

    this.pushEvent(record, {
      type: "status",
      step: "start",
      message: label,
      progress: 0,
    });

    const emitter: TaskEmitter = {
      progress: (step, message, options) => {
        this.pushEvent(record, {
          type: "progress",
          step,
          message,
          progress: options?.progress,
          data: options?.data,
        });
      },
    };

    void work(emitter).then(
      (result) => {
        const finishedAt = new Date().toISOString();
        record.summary.status = "succeeded";
        record.summary.updatedAt = finishedAt;
        record.summary.completedAt = finishedAt;
        record.summary.result = result;
        this.pushEvent(record, {
          type: "done",
          step: "done",
          message: `${label} complete.`,
          progress: 100,
          data: result,
        });
      },
      (error: unknown) => {
        const finishedAt = new Date().toISOString();
        const message = error instanceof Error ? error.message : String(error);
        record.summary.status = "failed";
        record.summary.updatedAt = finishedAt;
        record.summary.completedAt = finishedAt;
        record.summary.error = message;
        this.pushEvent(record, {
          type: "error",
          step: "error",
          message,
        });
      },
    );

    return { ...record.summary };
  }

  listTasks(): Array<AdminTaskSummary> {
    const result: Array<AdminTaskSummary> = [];
    for (const id of this.taskOrder) {
      const record = this.tasks.get(id);
      if (record) {
        result.push({ ...record.summary });
      }
    }
    return result;
  }

  getTask(taskId: string): AdminTaskSummary | null {
    const record = this.tasks.get(taskId);
    return record ? { ...record.summary } : null;
  }

  createSseResponse(taskId: string): Response {
    const record = this.tasks.get(taskId);
    if (!record) {
      return new Response(
        JSON.stringify({
          error: "not_found",
          message: `Task "${taskId}" not found.`,
        }),
        {
          status: 404,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const cleanup = (): void => {
      if (heartbeat !== null) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe !== null) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (event: AdminTaskEvent): void => {
          const payload = `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
          controller.enqueue(encoder.encode(payload));
          if (event.type === "done" || event.type === "error") {
            cleanup();
            try {
              controller.close();
            } catch {
              // Stream already closed.
            }
          }
        };

        // Replay existing events immediately.
        for (const existing of record.events) {
          sendEvent(existing);
          if (existing.type === "done" || existing.type === "error") {
            return;
          }
        }

        const listener = (event: AdminTaskEvent): void => {
          try {
            sendEvent(event);
          } catch {
            cleanup();
          }
        };

        record.subscribers.add(listener);
        unsubscribe = () => {
          record.subscribers.delete(listener);
        };

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            cleanup();
          }
        }, SSE_HEARTBEAT_INTERVAL_MS);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store",
        Connection: "keep-alive",
      },
    });
  }

  private pushEvent(
    record: InternalTaskRecord,
    eventInput: Omit<AdminTaskEvent, "seq" | "timestamp">,
  ): void {
    const timestamp = new Date().toISOString();
    const event: AdminTaskEvent = {
      seq: record.events.length + 1,
      type: eventInput.type,
      step: eventInput.step,
      message: eventInput.message,
      progress: eventInput.progress,
      data: eventInput.data,
      timestamp,
    };
    record.events.push(event);
    record.summary.updatedAt = timestamp;
    record.summary.lastEvent = event;

    for (const subscriber of record.subscribers) {
      subscriber(event);
    }
  }

  private pruneOldTasks(): void {
    while (this.taskOrder.length > MAX_RETAINED_TASKS) {
      const oldestId = this.taskOrder.pop();
      if (!oldestId) {
        break;
      }
      const record = this.tasks.get(oldestId);
      if (
        record &&
        (record.summary.status === "succeeded" ||
          record.summary.status === "failed")
      ) {
        this.tasks.delete(oldestId);
      }
    }
  }
}
