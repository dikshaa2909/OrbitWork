import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";

import { assertChannelAccess, deny, withWorkspaceAuth } from "@/lib/auth-middleware";
import { sanitizeHtml } from "@/lib/sanitize";
import {
  DATABASE_ID,
  CHANNELS_ID,
  CHANNEL_MEMBERS_ID,
  MESSAGES_ID,
  MESSAGE_REACTIONS_ID,
  PROJECTS_ID,
  TASKS_ID,
  MEMBERS_ID,
  ROLES_ID,
  ACADEMIC_TEAMS_ID,
  ACADEMIC_TEAM_MEMBERS_ID,
  TEAM_GUIDES_ID,
} from "@/config";
import { ID, Query, getAdminDatabases } from "@/lib/supabase";
import { can } from "@/lib/permissions/engine";
import {
  createChannelSchema,
  createMessageSchema,
  toggleReactionSchema,
  Channel,
  ChannelMember,
  Message,
  MessageReaction,
} from "../types";

const app = new Hono()
  // ===========================================================================
  // 1. List Channels for Workspace (Joined channels + Workspace public channels)
  // ===========================================================================
  .get(
    "/channels",
    zValidator(
      "query",
      z.object({
        workspaceId: z.string().trim().min(1),
      })
    ),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const user = c.get("user");
      const profile = c.get("permissionProfile");
      const { workspaceId } = c.req.valid("query");

      const adminDatabases = getAdminDatabases("chat:list-channels");

      try {
        // Find all channel memberships for current user
        const memberDocs = await adminDatabases.listDocuments<ChannelMember>(
          DATABASE_ID,
          CHANNEL_MEMBERS_ID,
          [Query.equal("member_id", user.$id)]
        );

        const joinedChannelIds = new Set(
          memberDocs.documents.map((m) => m.channel_id)
        );

        // Fetch all channels in workspace
        const allChannels = await adminDatabases.listDocuments<Channel>(
          DATABASE_ID,
          CHANNELS_ID,
          [
            Query.equal("workspace_id", workspaceId),
            Query.equal("is_archived", false),
            Query.orderAsc("created_at"),
          ]
        );

        const canViewAll = can(profile, "chat:channels.view_all");

        // Filter: user sees:
        // 1. Any channel where they are an explicit member
        // 2. Any WORKSPACE public channel
        // 3. If they have chat:channels.view_all, PROJECT/TEAM channels (BUT NEVER DMs, and NEVER academic teams where they are not a member)
        const visibleChannels: Channel[] = [];

        for (const ch of allChannels.documents) {
          const isMember = joinedChannelIds.has(ch.id);

          if (ch.type === "DM") {
            // Strictly direct participants only
            if (isMember) {
              visibleChannels.push(ch);
            }
          } else if (ch.team_id) {
            // Academic project team channel: Strictly restricted to group members and assigned faculty guide!
            // Even if caller has chat:channels.view_all (like HOD / Admin), they must NOT see private student group channels unless they are an assigned member!
            if (isMember) {
              visibleChannels.push(ch);
            }
          } else if (isMember || ch.type === "WORKSPACE") {
            visibleChannels.push(ch);
          } else if (
            canViewAll &&
            (ch.type === "PROJECT" || ch.type === "TEAM")
          ) {
            visibleChannels.push(ch);
          }
        }

        // Auto-provision default Department Announcements channel if none exists
        const hasWorkspaceChannel = allChannels.documents.some((ch) => ch.type === "WORKSPACE");
        if (!hasWorkspaceChannel) {
          try {
            const wsChannelId = ID.unique();
            const createdWsChannel = await adminDatabases.createDocument<Channel>(
              DATABASE_ID,
              CHANNELS_ID,
              wsChannelId,
              {
                id: wsChannelId,
                workspace_id: workspaceId,
                type: "WORKSPACE",
                name: "Department Announcements",
                description: "Department-wide notices and faculty announcements",
                created_by: user.$id,
                is_archived: false,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              }
            );
            visibleChannels.unshift(createdWsChannel);
          } catch {
            // Channel auto-create fallback
          }
        }

        // Batch populate DM partner details (eliminates N+1 queries)
        const dmChannels = visibleChannels.filter((ch) => ch.type === "DM");
        const partnerMap = new Map<string, { id: string; name: string; email: string }>();

        if (dmChannels.length > 0) {
          const dmChannelIds = dmChannels.map((ch) => ch.id);
          const allDmMembers = await adminDatabases.listDocuments<ChannelMember>(
            DATABASE_ID,
            CHANNEL_MEMBERS_ID,
            [Query.contains("channel_id", dmChannelIds)]
          );

          // Find the partner user IDs for each DM channel
          const partnerUserIds = new Set<string>();
          const channelToPartnerUserId = new Map<string, string>();

          for (const m of allDmMembers.documents) {
            if (m.member_id !== user.$id) {
              partnerUserIds.add(m.member_id);
              channelToPartnerUserId.set(m.channel_id, m.member_id);
            }
          }

          if (partnerUserIds.size > 0) {
            const partnerProfiles = await adminDatabases.listDocuments<{
              userId: string;
              name?: string;
              email?: string;
            }>(DATABASE_ID, MEMBERS_ID, [
              Query.equal("workspaceId", workspaceId),
              Query.contains("userId", Array.from(partnerUserIds)),
            ]);

            const profileByUserId = new Map<string, { name: string; email: string }>();
            for (const p of partnerProfiles.documents) {
              profileByUserId.set(p.userId, {
                name: p.name || p.email || "Teammate",
                email: p.email || "",
              });
            }

            channelToPartnerUserId.forEach((partnerUserId, channelId) => {
              const prof = profileByUserId.get(partnerUserId);
              if (prof) {
                partnerMap.set(channelId, {
                  id: partnerUserId,
                  name: prof.name,
                  email: prof.email,
                });
              }
            });
          }
        }

        const enrichedChannels = visibleChannels.map((ch) => {
          if (ch.type === "DM") {
            const partner = partnerMap.get(ch.id);
            return {
              ...ch,
              name: partner?.name || partner?.email || "Direct Message",
              dm_partner: partner || null,
            };
          }
          return ch;
        });

        return c.json({ data: enrichedChannels });
      } catch (err: unknown) {
        console.error("Error listing channels:", err);
        return c.json({ data: [] });
      }
    }
  )

  // ===========================================================================
  // 2. Create Channel / Direct Message
  // ===========================================================================
  .post(
    "/channels",
    zValidator("json", createChannelSchema),
    withWorkspaceAuth({ includeCollegePersona: false }),
    async (c) => {
      const user = c.get("user");
      const databases = c.get("databases");
      const profile = c.get("permissionProfile");
      const {
        workspaceId,
        type,
        name,
        description,
        projectId,
        teamId,
        recipientMemberId,
      } = c.req.valid("json");

      // Permission checks
      let resolvedRecipientUserId = recipientMemberId;
      if (type === "DM") {
        if (!can(profile, "chat:dm")) {
          return deny(c, "chat:dm");
        }
        if (!recipientMemberId) {
          return c.json(
            { error: "recipientMemberId is required for direct messages" },
            400
          );
        }
        // Verify DM recipient belongs to the same workspace (accepts userId or public.members.id)
        const matchingByUser = await databases.listDocuments<{ userId: string }>(
          DATABASE_ID,
          MEMBERS_ID,
          [
            Query.equal("workspaceId", workspaceId),
            Query.equal("userId", recipientMemberId),
            Query.limit(1),
          ]
        );
        if (matchingByUser.documents.length > 0) {
          resolvedRecipientUserId = matchingByUser.documents[0].userId;
        } else {
          const matchingByMember = await databases
            .getDocument<{ userId: string; workspaceId: string }>(
              DATABASE_ID,
              MEMBERS_ID,
              recipientMemberId
            )
            .catch(() => null);
          if (!matchingByMember || matchingByMember.workspaceId !== workspaceId) {
            return c.json({ error: "DM recipient does not belong to this workspace" }, 400);
          }
          resolvedRecipientUserId = matchingByMember.userId;
        }
      } else {
        if (!can(profile, "chat:channels.create")) {
          return deny(c, "chat:channels.create");
        }
      }

      if (projectId) {
        const targetProject = await databases
          .getDocument<{ workspaceId: string }>(DATABASE_ID, PROJECTS_ID, projectId)
          .catch(() => null);
        if (!targetProject || targetProject.workspaceId !== workspaceId) {
          return c.json({ error: "Project does not belong to this workspace" }, 400);
        }
      }

      if (teamId) {
        const targetTeam = await databases
          .getDocument<{ workspace_id: string }>(DATABASE_ID, ACADEMIC_TEAMS_ID, teamId)
          .catch(() => null);
        if (!targetTeam || targetTeam.workspace_id !== workspaceId) {
          return c.json({ error: "Academic team does not belong to this workspace" }, 400);
        }
      }

      const adminDatabases = getAdminDatabases("chat:create-channel");

      // Check if DM already exists between these 2 users (batch lookup)
      if (type === "DM" && resolvedRecipientUserId) {
        const myDMs = await adminDatabases.listDocuments<ChannelMember>(
          DATABASE_ID,
          CHANNEL_MEMBERS_ID,
          [Query.equal("member_id", user.$id)]
        );

        const myChannelIds = myDMs.documents.map((dm) => dm.channel_id);

        if (myChannelIds.length > 0) {
          const sharedMemberships = await adminDatabases.listDocuments<ChannelMember>(
            DATABASE_ID,
            CHANNEL_MEMBERS_ID,
            [
              Query.equal("member_id", resolvedRecipientUserId),
              Query.contains("channel_id", myChannelIds),
            ]
          );

          if (sharedMemberships.documents.length > 0) {
            for (const shared of sharedMemberships.documents) {
              const channel = await adminDatabases
                .getDocument<Channel>(DATABASE_ID, CHANNELS_ID, shared.channel_id)
                .catch(() => null);

              if (channel && channel.type === "DM" && channel.workspace_id === workspaceId) {
                return c.json({ data: channel });
              }
            }
          }
        }
      }

      const channelId = ID.unique();
      const newChannel = await adminDatabases.createDocument<Channel>(
        DATABASE_ID,
        CHANNELS_ID,
        channelId,
        {
          id: channelId,
          workspace_id: workspaceId,
          type,
          name: name || (type === "DM" ? "Direct Message" : "New Channel"),
          description: description || null,
          project_id: projectId || null,
          team_id: teamId || null,
          created_by: user.$id,
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
      );

      // Add creator as OWNER
      await adminDatabases.createDocument<ChannelMember>(
        DATABASE_ID,
        CHANNEL_MEMBERS_ID,
        ID.unique(),
        {
          channel_id: channelId,
          member_id: user.$id,
          role: "OWNER",
          joined_at: new Date().toISOString(),
        }
      );

      // If DM, add recipient as MEMBER (channel_members.member_id uses auth.users.id)
      if (type === "DM" && resolvedRecipientUserId) {
        await adminDatabases.createDocument<ChannelMember>(
          DATABASE_ID,
          CHANNEL_MEMBERS_ID,
          ID.unique(),
          {
            channel_id: channelId,
            member_id: resolvedRecipientUserId,
            role: "MEMBER",
            joined_at: new Date().toISOString(),
          }
        );
      }

      return c.json({ data: newChannel });
    }
  )

  // ===========================================================================
  // 3. Get Messages for Channel (Cursor pagination & threads)
  // ===========================================================================
  .get(
    "/channels/:channelId/messages",
    zValidator(
      "query",
      z.object({
        limit: z.coerce.number().min(1).max(100).default(50),
        parentMessageId: z.string().optional(),
      })
    ),
    withWorkspaceAuth({ resource: "channel", includeCollegePersona: false }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const { channelId } = c.req.param();
      const { limit, parentMessageId } = c.req.valid("query");

      const adminDatabases = getAdminDatabases("chat:get-messages");
      const access = await assertChannelAccess(adminDatabases, channelId, user.$id, member.id, {
        profile,
        mode: "read",
      });
      if (!access.allowed) {
        return c.json({ error: access.error }, access.status);
      }
      const channel = access.channel;

      // Query messages
      const queries = [
        Query.equal("channel_id", channelId),
        Query.orderDesc("created_at"),
        Query.limit(limit),
      ];

      if (parentMessageId) {
        queries.push(Query.equal("parent_message_id", parentMessageId));
      }

      const messagesDoc = await adminDatabases.listDocuments<Message>(
        DATABASE_ID,
        MESSAGES_ID,
        queries
      );

      // Fetch reactions & authors
      const messageIds = messagesDoc.documents.map((m) => m.id);

      const reactions =
        messageIds.length > 0
          ? await adminDatabases.listDocuments<MessageReaction>(
              DATABASE_ID,
              MESSAGE_REACTIONS_ID,
              [Query.contains("message_id", messageIds)]
            )
          : { documents: [] };

      // Map reactions by message
      const reactionsByMsg = new Map<string, MessageReaction[]>();
      for (const r of reactions.documents) {
        const list = reactionsByMsg.get(r.message_id) || [];
        list.push(r);
        reactionsByMsg.set(r.message_id, list);
      }

      // Fetch author profiles
      const authorIds = Array.from(
        new Set(messagesDoc.documents.map((m) => m.author_id))
      );
      const [authors, profilesDoc] = await Promise.all([
        adminDatabases.listDocuments<{
          id: string;
          userId: string;
          role?: string;
          roleId?: string;
        }>(DATABASE_ID, MEMBERS_ID, [
          Query.equal("workspaceId", channel.workspace_id),
          Query.contains("userId", authorIds),
        ]),
        adminDatabases.listDocuments<{
          id: string;
          name: string;
          email: string;
        }>(DATABASE_ID, "profiles", [
          Query.contains("id", authorIds),
        ]).catch(() => ({ documents: [] })),
      ]);

      const profileMap = new Map<string, { name: string; email: string }>();
      for (const p of profilesDoc.documents) {
        profileMap.set(p.id, { name: p.name, email: p.email });
      }

      const roleIds = authors.documents.map((a) => a.roleId).filter(Boolean) as string[];
      let rolesDoc: { documents: Array<{ id: string; name: string }> } = { documents: [] };
      if (roleIds.length > 0) {
        rolesDoc = await adminDatabases.listDocuments<{ id: string; name: string }>(
          DATABASE_ID,
          ROLES_ID,
          [Query.contains("id", roleIds)]
        ).catch(() => ({ documents: [] }));
      }
      const roleNameMap = new Map<string, string>();
      for (const r of rolesDoc.documents) roleNameMap.set(r.id, r.name);

      const authorMap = new Map<string, { id: string; name: string; email: string; role?: string; roleName?: string }>();
      for (const a of authors.documents) {
        const prof = profileMap.get(a.userId);
        const resolvedRoleName = (a.roleId ? roleNameMap.get(a.roleId) : null) || a.role;
        authorMap.set(a.userId, {
          id: a.id,
          name: prof?.name || a.userId,
          email: prof?.email || "",
          role: a.role,
          roleName: resolvedRoleName,
        });
      }

      // Author academic role resolution for college/team context
      const guideMemberIds = new Set<string>();
      const leadMemberIds = new Set<string>();
      const studentMemberIds = new Set<string>();

      if (channel.team_id) {
        try {
          const [teamDoc, guidesDoc, teamMembersDoc] = await Promise.all([
            adminDatabases.getDocument<{ lead_member_id?: string }>(
              DATABASE_ID,
              ACADEMIC_TEAMS_ID,
              channel.team_id
            ).catch(() => null),
            adminDatabases.listDocuments<{ guide_member_id: string }>(
              DATABASE_ID,
              TEAM_GUIDES_ID,
              [Query.equal("team_id", channel.team_id)]
            ).catch(() => ({ documents: [] })),
            adminDatabases.listDocuments<{ member_id: string; role: string }>(
              DATABASE_ID,
              ACADEMIC_TEAM_MEMBERS_ID,
              [Query.equal("team_id", channel.team_id)]
            ).catch(() => ({ documents: [] })),
          ]);

          if (teamDoc?.lead_member_id) {
            leadMemberIds.add(teamDoc.lead_member_id);
          }
          for (const g of guidesDoc.documents) {
            guideMemberIds.add(g.guide_member_id);
          }
          for (const m of teamMembersDoc.documents) {
            if (m.role === "LEAD") {
              leadMemberIds.add(m.member_id);
            } else {
              studentMemberIds.add(m.member_id);
            }
          }
        } catch {
          // ignore lookup fallback
        }
      }

      const enrichedMessages: Message[] = messagesDoc.documents
        .map((m) => {
          const authorData = authorMap.get(m.author_id);
          const authorMemberId = authorData?.id || m.author_id;

          let authorRole = "";
          let authorRoleLabel = "";

          if (channel.team_id) {
            if (guideMemberIds.has(authorMemberId) || guideMemberIds.has(m.author_id)) {
              authorRole = "FACULTY_GUIDE";
              authorRoleLabel = "Faculty Guide";
            } else if (leadMemberIds.has(authorMemberId) || leadMemberIds.has(m.author_id)) {
              authorRole = "TEAM_LEAD";
              authorRoleLabel = "Team Lead";
            } else if (studentMemberIds.has(authorMemberId) || studentMemberIds.has(m.author_id)) {
              authorRole = "STUDENT";
              authorRoleLabel = "Student";
            }
          } else {
            // General workspace channels
            if (
              authorData?.roleName?.toLowerCase().includes("faculty") ||
              authorData?.roleName?.toLowerCase().includes("guide") ||
              authorData?.role === "PROJECT_MANAGER"
            ) {
              authorRole = "FACULTY_GUIDE";
              authorRoleLabel = "Faculty Guide";
            } else if (
              authorData?.roleName?.toLowerCase().includes("admin") ||
              authorData?.roleName?.toLowerCase().includes("owner") ||
              authorData?.roleName?.toLowerCase().includes("hod") ||
              authorData?.role === "ADMIN" ||
              authorData?.role === "OWNER"
            ) {
              authorRole = "HOD";
              authorRoleLabel = "HOD";
            } else if (authorData?.roleName?.toLowerCase().includes("lead")) {
              authorRole = "TEAM_LEAD";
              authorRoleLabel = "Team Lead";
            } else {
              authorRole = "STUDENT";
              authorRoleLabel = "Student";
            }
          }

          return {
            ...m,
            author_name: authorData?.name || "Teammate",
            author_email: authorData?.email || "",
            author_role: authorRole || undefined,
            author_role_label: authorRoleLabel || undefined,
            reactions: reactionsByMsg.get(m.id) || [],
          };
        })
        .reverse(); // ascending order for display

      return c.json({ data: enrichedMessages });
    }
  )

  // ===========================================================================
  // 4. Post Message to Channel
  // ===========================================================================
  .post(
    "/channels/:channelId/messages",
    zValidator("json", createMessageSchema),
    withWorkspaceAuth({ resource: "channel", includeCollegePersona: false }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const { channelId } = c.req.param();
      const { body, parentMessageId, taskId } = c.req.valid("json");

      const adminDatabases = getAdminDatabases("chat:create-message");
      const access = await assertChannelAccess(adminDatabases, channelId, user.$id, member.id, {
        profile,
        mode: "write",
      });
      if (!access.allowed) {
        return c.json({ error: access.error }, access.status);
      }

      // If workspace channel and not joined, auto-join
      if (access.channel.type === "WORKSPACE" && !access.isMember) {
        await adminDatabases.createDocument<ChannelMember>(
          DATABASE_ID,
          CHANNEL_MEMBERS_ID,
          ID.unique(),
          {
            channel_id: channelId,
            member_id: user.$id,
            role: "MEMBER",
            joined_at: new Date().toISOString(),
          }
        );
      }

      const sanitizedBody = sanitizeHtml(body);
      const messageId = ID.unique();
      const newMessage = await adminDatabases.createDocument<Message>(
        DATABASE_ID,
        MESSAGES_ID,
        messageId,
        {
          id: messageId,
          channel_id: channelId,
          author_id: user.$id,
          parent_message_id: parentMessageId || null,
          body: sanitizedBody,
          task_id: taskId || null,
          created_at: new Date().toISOString(),
        }
      );

      return c.json({
        data: {
          ...newMessage,
          author_name: user.name || user.email || "Me",
          author_email: user.email || "",
          reactions: [],
        },
      });
    }
  )

  // ===========================================================================
  // 5. Toggle Reaction on Message
  // ===========================================================================
  .post(
    "/messages/:messageId/reactions",
    zValidator("json", toggleReactionSchema),
    withWorkspaceAuth({
      includeCollegePersona: false,
      resolveWorkspaceId: async (c) => {
        const messageId = c.req.param("messageId");
        if (!messageId) return undefined;
        const adminDb = getAdminDatabases("chat:reaction-ws");
        const msg = await adminDb
          .getDocument<Message>(DATABASE_ID, MESSAGES_ID, messageId)
          .catch(() => null);
        if (!msg) return undefined;
        const ch = await adminDb
          .getDocument<Channel>(DATABASE_ID, CHANNELS_ID, msg.channel_id)
          .catch(() => null);
        return ch?.workspace_id;
      },
    }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const profile = c.get("permissionProfile");
      const { messageId } = c.req.param();
      const { emoji } = c.req.valid("json");

      const adminDatabases = getAdminDatabases("chat:toggle-reaction");

      const message = await adminDatabases
        .getDocument<Message>(DATABASE_ID, MESSAGES_ID, messageId)
        .catch(() => null);

      if (!message) return c.json({ error: "Message not found" }, 404);

      const access = await assertChannelAccess(
        adminDatabases,
        message.channel_id,
        user.$id,
        member.id,
        { profile, mode: "write" }
      );
      if (!access.allowed) {
        return c.json({ error: access.error }, access.status);
      }

      // Check if user already added this reaction
      const existing = await adminDatabases.listDocuments<MessageReaction>(
        DATABASE_ID,
        MESSAGE_REACTIONS_ID,
        [
          Query.equal("message_id", messageId),
          Query.equal("member_id", user.$id),
          Query.equal("emoji", emoji),
        ]
      );

      if (existing.documents.length > 0) {
        // Toggle OFF (delete reaction)
        await adminDatabases.deleteDocument(
          DATABASE_ID,
          MESSAGE_REACTIONS_ID,
          existing.documents[0].id
        );
        return c.json({ data: { messageId, emoji, active: false } });
      }

      // Toggle ON (create reaction)
      const reactionId = ID.unique();
      const newReaction = await adminDatabases.createDocument<MessageReaction>(
        DATABASE_ID,
        MESSAGE_REACTIONS_ID,
        reactionId,
        {
          id: reactionId,
          message_id: messageId,
          member_id: user.$id,
          emoji,
          created_at: new Date().toISOString(),
        }
      );

      return c.json({ data: { ...newReaction, active: true } });
    }
  )

  // ===========================================================================
  // 6. Convert Message to Task Draft
  // ===========================================================================
  .post(
    "/messages/:messageId/convert-to-task",
    zValidator(
      "json",
      z.object({
        projectId: z.string().trim().min(1, "Project ID is required"),
        title: z.string().optional(),
      })
    ),
    withWorkspaceAuth({
      includeCollegePersona: false,
      resolveWorkspaceId: async (c) => {
        const messageId = c.req.param("messageId");
        if (!messageId) return undefined;
        const adminDb = getAdminDatabases("chat:convert-ws");
        const msg = await adminDb
          .getDocument<Message>(DATABASE_ID, MESSAGES_ID, messageId)
          .catch(() => null);
        if (!msg) return undefined;
        const ch = await adminDb
          .getDocument<Channel>(DATABASE_ID, CHANNELS_ID, msg.channel_id)
          .catch(() => null);
        return ch?.workspace_id;
      },
    }),
    async (c) => {
      const user = c.get("user");
      const member = c.get("member");
      const databases = c.get("databases");
      const workspaceId = c.get("workspaceId");
      const profile = c.get("permissionProfile");
      const { messageId } = c.req.param();
      const { projectId, title } = c.req.valid("json");

      const adminDatabases = getAdminDatabases("chat:convert-to-task");

      const message = await adminDatabases
        .getDocument<Message>(DATABASE_ID, MESSAGES_ID, messageId)
        .catch(() => null);

      if (!message) return c.json({ error: "Message not found" }, 404);

      const access = await assertChannelAccess(
        adminDatabases,
        message.channel_id,
        user.$id,
        member.id,
        { profile, mode: "write" }
      );
      if (!access.allowed) {
        return c.json({ error: access.error }, access.status);
      }

      if (!can(profile, "tasks:create", { projectId })) {
        return deny(c, "tasks:create");
      }

      const targetProject = await databases
        .getDocument<{ workspaceId: string }>(DATABASE_ID, PROJECTS_ID, projectId)
        .catch(() => null);
      if (!targetProject || targetProject.workspaceId !== workspaceId) {
        return c.json({ error: "Project does not belong to this workspace" }, 400);
      }

      // Generate task from message (strictly write public.members.id TEXT for assigneeId & reporterId)
      const taskId = ID.unique();
      const sanitizedBody = sanitizeHtml(message.body);
      const taskName =
        title?.trim() ||
        sanitizedBody.slice(0, 60).replace(/<[^>]*>/g, "") ||
        "Converted Task from Chat";

      const newTask = await adminDatabases.createDocument(
        DATABASE_ID,
        TASKS_ID,
        taskId,
        {
          id: taskId,
          name: taskName,
          workspaceId,
          projectId,
          description: sanitizedBody,
          status: "TODO",
          assigneeId: profile.id,
          reporterId: profile.id,
          position: 1000,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
      );

      // Link task to message
      await adminDatabases.updateDocument(
        DATABASE_ID,
        MESSAGES_ID,
        messageId,
        {
          task_id: taskId,
        }
      );

      return c.json({ data: newTask });
    }
  );

export default app;

