import OpenAI from "openai";
import type { AiUsageLog, GptResponse, Task, User } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetAiUsageStats,
  GetAllTasksByUser,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  AI_ACTION_GENERATE_SCHEDULE,
  AI_RATE_LIMIT,
  estimateCostUsd,
  getRateLimitMaxRequests,
  isRateLimitExceeded,
  rateLimitWindowStart,
  shouldChargeCredits,
  type TokenUsage,
} from "./aiCostControl";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });
const SCHEDULE_MODEL = "gpt-3.5-turbo";

//#region Actions
const generateGptResponseInputSchema = z.object({
  hours: z.number(),
  /**
   * Optional client-generated key. Same user + key returns the prior success
   * payload instead of calling OpenAI / charging again (retry & double-submit safe).
   */
  idempotencyKey: z.string().min(8).max(128).optional(),
});

type GenerateGptResponseInput = z.infer<typeof generateGptResponseInputSchema>;

export const generateGptResponse: GenerateGptResponse<
  GenerateGptResponseInput,
  GeneratedSchedule
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { hours, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    generateGptResponseInputSchema,
    rawArgs,
  );

  if (idempotencyKey) {
    const existing = await context.entities.AiUsageLog.findUnique({
      where: {
        userId_idempotencyKey: {
          userId: context.user.id,
          idempotencyKey,
        },
      },
    });
    if (existing) {
      return replayOrRejectExistingUsage(existing);
    }
  }

  await assertWithinRateLimit(context.user);

  // Reserve a credit *before* calling OpenAI so concurrent requests cannot
  // overspend. Subscribers skip the debit; free users get a refund on failure.
  const creditCharged = await reserveCreditIfNeeded(context.user);

  let usageLog: AiUsageLog;
  try {
    usageLog = await context.entities.AiUsageLog.create({
      data: {
        user: { connect: { id: context.user.id } },
        action: AI_ACTION_GENERATE_SCHEDULE,
        status: "pending",
        creditCharged,
        idempotencyKey: idempotencyKey ?? null,
        model: SCHEDULE_MODEL,
      },
    });
  } catch (error) {
    // Concurrent insert with the same idempotency key: refund and replay.
    if (idempotencyKey && isUniqueConstraintError(error)) {
      if (creditCharged) {
        await refundCredit(context.user.id);
      }
      const existing = await context.entities.AiUsageLog.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: context.user.id,
            idempotencyKey,
          },
        },
      });
      if (existing) {
        return replayOrRejectExistingUsage(existing);
      }
    }
    if (creditCharged) {
      await refundCredit(context.user.id);
    }
    throw error;
  }

  try {
    const tasks = await context.entities.Task.findMany({
      where: {
        user: {
          id: context.user.id,
        },
      },
    });

    const { schedule, tokenUsage } = await generateScheduleWithGpt(
      tasks,
      hours,
    );

    const estimatedCostUsd = estimateCostUsd(SCHEDULE_MODEL, tokenUsage);

    await prisma.$transaction([
      context.entities.GptResponse.create({
        data: {
          user: { connect: { id: context.user.id } },
          content: JSON.stringify(schedule),
        },
      }),
      context.entities.AiUsageLog.update({
        where: { id: usageLog.id },
        data: {
          status: "success",
          promptTokens: tokenUsage.promptTokens,
          completionTokens: tokenUsage.completionTokens,
          totalTokens: tokenUsage.totalTokens,
          estimatedCostUsd,
          resultJson: JSON.stringify(schedule),
        },
      }),
    ]);

    return schedule;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown AI generation error";

    await context.entities.AiUsageLog.update({
      where: { id: usageLog.id },
      data: {
        status: "failed",
        errorMessage: message.slice(0, 500),
        creditCharged: false,
      },
    });

    if (creditCharged) {
      await refundCredit(context.user.id);
    }

    if (error instanceof HttpError) {
      throw error;
    }

    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }
};

function replayOrRejectExistingUsage(
  existing: AiUsageLog,
): GeneratedSchedule {
  if (existing.status === "success" && existing.resultJson) {
    return generatedScheduleSchema.parse(JSON.parse(existing.resultJson));
  }
  if (existing.status === "pending") {
    throw new HttpError(
      409,
      "A request with this idempotency key is already in progress",
    );
  }
  throw new HttpError(
    409,
    "This idempotency key was already used. Generate a new key to retry.",
  );
}

async function assertWithinRateLimit(
  user: User,
): Promise<void> {
  const maxRequests = getRateLimitMaxRequests(user);
  const recentRequestCount = await prisma.aiUsageLog.count({
    where: {
      userId: user.id,
      action: AI_ACTION_GENERATE_SCHEDULE,
      createdAt: { gte: rateLimitWindowStart() },
      status: { in: ["pending", "success"] },
    },
  });

  if (isRateLimitExceeded(recentRequestCount, maxRequests)) {
    throw new HttpError(
      429,
      `Rate limit exceeded: max ${maxRequests} AI requests per ${AI_RATE_LIMIT.windowMs / 1000}s. Try again shortly.`,
    );
  }
}

/**
 * Atomically debit one credit when the user is not subscribed.
 * Uses updateMany + credits > 0 so two concurrent calls cannot both succeed
 * when only one credit remains (the classic check-then-act race).
 */
async function reserveCreditIfNeeded(user: User): Promise<boolean> {
  if (!shouldChargeCredits(user)) {
    return false;
  }

  const result = await prisma.user.updateMany({
    where: {
      id: user.id,
      credits: { gt: 0 },
    },
    data: {
      credits: { decrement: 1 },
    },
  });

  if (result.count === 0) {
    await prisma.aiUsageLog.create({
      data: {
        userId: user.id,
        action: AI_ACTION_GENERATE_SCHEDULE,
        status: "insufficient_credits",
        creditCharged: false,
        model: SCHEDULE_MODEL,
        errorMessage: "User has no subscription and is out of credits",
      },
    });
    throw new HttpError(
      402,
      "User has no subscription and is out of credits",
    );
  }

  return true;
}

async function refundCredit(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { credits: { increment: 1 } },
  });
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

const createTaskInputSchema = z.object({
  description: z.string().nonempty(),
});

type CreateTaskInput = z.infer<typeof createTaskInputSchema>;

export const createTask: CreateTask<CreateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { description } = ensureArgsSchemaOrThrowHttpError(
    createTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.create({
    data: {
      description,
      user: { connect: { id: context.user.id } },
    },
  });

  return task;
};

const updateTaskInputSchema = z.object({
  id: z.string().nonempty(),
  isDone: z.boolean().optional(),
  time: z.string().optional(),
});

type UpdateTaskInput = z.infer<typeof updateTaskInputSchema>;

export const updateTask: UpdateTask<UpdateTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id, isDone, time } = ensureArgsSchemaOrThrowHttpError(
    updateTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.update({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
    data: {
      isDone,
      time,
    },
  });

  return task;
};

const deleteTaskInputSchema = z.object({
  id: z.string().nonempty(),
});

type DeleteTaskInput = z.infer<typeof deleteTaskInputSchema>;

export const deleteTask: DeleteTask<DeleteTaskInput, Task> = async (
  rawArgs,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteTaskInputSchema,
    rawArgs,
  );

  const task = await context.entities.Task.delete({
    where: {
      id,
      user: {
        id: context.user.id,
      },
    },
  });

  return task;
};
//#endregion

//#region Queries
export const getGptResponses: GetGptResponses<void, GptResponse[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.GptResponse.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
  });
};

export const getAllTasksByUser: GetAllTasksByUser<void, Task[]> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.Task.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

export type AiUsageStats = {
  credits: number;
  isSubscribed: boolean;
  rateLimitMax: number;
  rateLimitWindowSeconds: number;
  requestsInWindow: number;
  totalSuccessfulCalls: number;
  totalTokensUsed: number;
  estimatedCostUsd: number;
  recentLogs: Array<{
    id: string;
    createdAt: Date;
    status: string;
    totalTokens: number | null;
    estimatedCostUsd: number | null;
    creditCharged: boolean;
    errorMessage: string | null;
  }>;
};

export const getAiUsageStats: GetAiUsageStats<void, AiUsageStats> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const user = await context.entities.User.findUniqueOrThrow({
    where: { id: context.user.id },
  });

  const windowStart = rateLimitWindowStart();
  const rateLimitMax = getRateLimitMaxRequests(user);

  const [requestsInWindow, successfulLogs, recentLogs] = await Promise.all([
    context.entities.AiUsageLog.count({
      where: {
        userId: user.id,
        action: AI_ACTION_GENERATE_SCHEDULE,
        createdAt: { gte: windowStart },
        status: { in: ["pending", "success"] },
      },
    }),
    context.entities.AiUsageLog.findMany({
      where: {
        userId: user.id,
        action: AI_ACTION_GENERATE_SCHEDULE,
        status: "success",
      },
      select: {
        totalTokens: true,
        estimatedCostUsd: true,
      },
    }),
    context.entities.AiUsageLog.findMany({
      where: {
        userId: user.id,
        action: AI_ACTION_GENERATE_SCHEDULE,
      },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        createdAt: true,
        status: true,
        totalTokens: true,
        estimatedCostUsd: true,
        creditCharged: true,
        errorMessage: true,
      },
    }),
  ]);

  const totalTokensUsed = successfulLogs.reduce(
    (sum, log) => sum + (log.totalTokens ?? 0),
    0,
  );
  const estimatedCostUsd = successfulLogs.reduce(
    (sum, log) => sum + (log.estimatedCostUsd ?? 0),
    0,
  );

  return {
    credits: user.credits,
    isSubscribed: !shouldChargeCredits(user),
    rateLimitMax,
    rateLimitWindowSeconds: AI_RATE_LIMIT.windowMs / 1000,
    requestsInWindow,
    totalSuccessfulCalls: successfulLogs.length,
    totalTokensUsed,
    estimatedCostUsd: Math.round(estimatedCostUsd * 1_000_000) / 1_000_000,
    recentLogs,
  };
};
//#endregion

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<{ schedule: GeneratedSchedule; tokenUsage: TokenUsage }> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: SCHEDULE_MODEL,
    messages: [
      {
        role: "system",
        content:
          "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
      },
      {
        role: "user",
        content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
          parsedTasks,
        )}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "parseTodaysSchedule",
          description: "parses the days tasks and returns a schedule",
          parameters: z.toJSONSchema(generatedScheduleSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "parseTodaysSchedule",
      },
    },
    temperature: 1,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  if (gptResponse === undefined) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const schedule = generatedScheduleSchema.parse(JSON.parse(gptResponse));
  const usage = completion.usage;
  const tokenUsage: TokenUsage = {
    promptTokens: usage?.prompt_tokens ?? 0,
    completionTokens: usage?.completion_tokens ?? 0,
    totalTokens: usage?.total_tokens ?? 0,
  };

  return { schedule, tokenUsage };
}
