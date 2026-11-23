import { Router } from "express";
import { storage } from "../storage";
import { sendPushToUsers } from "../push";
import { hasAnyRole, COACH_CAPTAIN } from "../helpers";
import { mergeAuthoredEntries, deletedIds } from "../services/taskEntries";

const router = Router();

// ---------------------------------------------------------------------------
// Notifications are personal: you read, mark and delete only your own, and the
// sender of one you create is always you.
// ---------------------------------------------------------------------------

router.get("/notifications", async (req, res) => {
  try {
    res.json(await storage.getNotificationsByUser(req.userId!));
  } catch (error) {
    console.error("Error fetching notifications:", error);
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

router.post("/notifications", async (req, res) => {
  try {
    const toUserId = parseInt(req.body.toUserId);
    const message = typeof req.body.message === "string" ? req.body.message.slice(0, 2000) : "";
    if (!Number.isFinite(toUserId) || !message) {
      return res.status(400).json({ error: "toUserId and message are required" });
    }
    const taskId = req.body.taskId != null ? parseInt(req.body.taskId) : null;
    const notification = await storage.createNotification({
      toUserId,
      fromUserId: req.userId!,
      taskId: Number.isFinite(taskId) ? taskId : null,
      message,
      read: false,
    });
    res.status(201).json(notification);
    // Fire a device push to the recipient (best-effort, after responding).
    const sender = await storage.getUser(req.userId!).catch(() => null);
    // The message body describes the event (mention, assignment, …); keep the
    // title to who triggered it so it reads correctly for every notification type.
    sendPushToUsers([notification.toUserId], {
      title: sender?.name ? `${sender.name} • PioByte Hub` : "PioByte Hub",
      body: notification.message || "You have a new notification",
      url: "/",
      tag: `notification-${notification.id}`,
    });
  } catch (error) {
    console.error("Error creating notification:", error);
    if (!res.headersSent) res.status(500).json({ error: "Failed to create notification" });
  }
});

router.put("/notifications/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await storage.getNotification(id);
    if (!existing || existing.toUserId !== req.userId) return res.status(404).json({ error: "Notification not found" });
    if (req.body.read === undefined) return res.json(existing);
    const notification = await storage.updateNotification(id, { read: !!req.body.read });
    res.json(notification);
  } catch (error) {
    console.error("Error updating notification:", error);
    res.status(500).json({ error: "Failed to update notification" });
  }
});

router.delete("/notifications/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await storage.getNotification(id);
    if (!existing || existing.toUserId !== req.userId) return res.status(404).json({ error: "Notification not found" });
    await storage.deleteNotification(id);
    res.status(204).send();
  } catch (error) {
    console.error("Error deleting notification:", error);
    res.status(500).json({ error: "Failed to delete notification" });
  }
});

// ---------------------------------------------------------------------------
// Announcements: anyone (not muted) may post; the author or a Coach/Captain
// may edit or delete one. Anyone may comment; a comment is deleted by its
// author, the announcement's author, or a Coach/Captain.
// ---------------------------------------------------------------------------

router.get("/announcements", async (req, res) => {
  try {
    const announcements = await storage.getAnnouncements();
    res.json(announcements);
  } catch (error) {
    console.error("Error fetching announcements:", error);
    res.status(500).json({ error: "Failed to fetch announcements" });
  }
});

const ANNOUNCEMENT_FIELDS = ["text", "scope", "targetDepartment"] as const;

router.post("/announcements", async (req, res) => {
  try {
    const author = await storage.getUser(req.userId!);
    if (!author) return res.status(401).json({ error: "Authentication required" });
    if (author.muted) {
      return res.status(403).json({ error: "User is muted and cannot post announcements" });
    }
    const data: any = { authorId: req.userId!, comments: [] };
    for (const f of ANNOUNCEMENT_FIELDS) if (req.body[f] !== undefined) data[f] = req.body[f];
    if (typeof data.text !== "string" || !data.text.trim()) return res.status(400).json({ error: "Announcement text is required" });
    const announcement = await storage.createAnnouncement(data);
    res.status(201).json(announcement);
  } catch (error) {
    console.error("Error creating announcement:", error);
    res.status(500).json({ error: "Failed to create announcement" });
  }
});

router.put("/announcements/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const uid = req.userId!;
    const isManager = hasAnyRole(req.userRoles || [], COACH_CAPTAIN);
    const announcement = await storage.updateAnnouncementLocked(id, (existing) => {
      const canEdit = existing.authorId === uid || isManager;
      const patch: any = {};
      // The client PUTs the whole announcement even to add a comment, so for
      // a commenter the other fields are simply ignored rather than refused.
      if (canEdit) {
        for (const f of ANNOUNCEMENT_FIELDS) if (req.body[f] !== undefined) patch[f] = req.body[f];
      }
      if ("comments" in req.body || req.body.deletedCommentIds !== undefined) {
        patch.comments = mergeAuthoredEntries(existing.comments, req.body.comments, uid, deletedIds(req.body.deletedCommentIds),
          c => canEdit || String(c.userId) === String(uid));
      }
      return Object.keys(patch).length ? patch : null;
    });
    if (!announcement) return res.status(404).json({ error: "Announcement not found" });
    res.json(announcement);
  } catch (error) {
    console.error("Error updating announcement:", error);
    res.status(500).json({ error: "Failed to update announcement" });
  }
});

router.delete("/announcements/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await storage.getAnnouncement(id);
    if (!existing) return res.status(404).json({ error: "Announcement not found" });
    if (existing.authorId !== req.userId && !hasAnyRole(req.userRoles || [], COACH_CAPTAIN)) {
      return res.status(403).json({ error: "Only the author or a Coach/Captain can delete an announcement" });
    }
    await storage.deleteAnnouncement(id);
    res.status(204).send();
  } catch (error) {
    console.error("Error deleting announcement:", error);
    res.status(500).json({ error: "Failed to delete announcement" });
  }
});

export default router;
