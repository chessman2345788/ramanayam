"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Radio,
  Play,
  Square,
  RefreshCw,
  Trash2,
  EyeOff,
  RotateCcw,
  VolumeX,
  Ban,
  Plus,
  Save,
  Loader2,
  ShieldAlert,
  Clock,
  Users,
} from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminToast } from "@/components/admin/ui";
import {
  AdminDarshanMessage,
  AdminDarshanStream,
  AdminModerationLog,
  AdminService,
} from "@/services/admin.service";
import { getDarshanSocket } from "@/lib/socket";

interface AartiRow {
  name: string;
  time: string;
  active: boolean;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function toFormState(stream: AdminDarshanStream) {
  return {
    title: stream.title || "",
    templeName: stream.templeName || stream.temple || "",
    location: stream.location || "",
    deity: stream.deity || "",
    currentAarti: stream.currentAarti || "",
    description: stream.description || "",
    thumbnailUrl: stream.thumbnailUrl || "",
    playbackId: stream.playbackId || "",
    streamUrl: stream.streamUrl || "",
    scheduledAt: stream.scheduledAt ? new Date(stream.scheduledAt).toISOString().slice(0, 16) : "",
    isFeatured: Boolean(stream.isFeatured),
    isActive: stream.isActive !== undefined ? Boolean(stream.isActive) : true,
    aartiSchedule: Array.isArray(stream.aartiSchedule) ? stream.aartiSchedule : ([] as AartiRow[]),
  };
}

export default function AdminLiveDarshanPage() {
  const [streams, setStreams] = useState<AdminDarshanStream[]>([]);
  const [selectedStreamId, setSelectedStreamId] = useState<string>("");
  const [messages, setMessages] = useState<AdminDarshanMessage[]>([]);
  const [logs, setLogs] = useState<AdminModerationLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [formState, setFormState] = useState({
    title: "",
    templeName: "",
    location: "",
    deity: "",
    currentAarti: "",
    description: "",
    thumbnailUrl: "",
    playbackId: "",
    streamUrl: "",
    scheduledAt: "",
    isFeatured: false,
    isActive: true,
    aartiSchedule: [] as AartiRow[],
  });

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const selectedStream = streams.find((s) => s.id === selectedStreamId) || null;

  const refreshStreams = useCallback(async () => {
    try {
      const list = await AdminService.fetchDarshanStreamsFromApi();
      setStreams(list);
      if (list.length > 0) {
        setSelectedStreamId((prev) => {
          const targetId = prev && list.some((s) => s.id === prev) ? prev : list[0].id;
          const target = list.find((s) => s.id === targetId);
          if (target) setFormState(toFormState(target));
          return targetId;
        });
      }
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Failed to load Live Darshan streams."));
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  const refreshMessagesAndLogs = useCallback(
    async (streamId: string) => {
      if (!streamId) return;
      try {
        const [msgRes, logList] = await Promise.all([
          AdminService.fetchDarshanMessagesFromApi(streamId, { limit: 60 }),
          AdminService.fetchDarshanModerationLogsFromApi(streamId, 30),
        ]);
        setMessages(msgRes.messages);
        setLogs(logList);
      } catch (err: unknown) {
        showToast(getErrorMessage(err, "Failed to load stream chat & logs."));
      }
    },
    [showToast],
  );

  useEffect(() => {
    let cancelled = false;
    AdminService.fetchDarshanStreamsFromApi()
      .then((list) => {
        if (cancelled) return;
        setStreams(list);
        if (list.length > 0) {
          setSelectedStreamId(list[0].id);
          setFormState(toFormState(list[0]));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          showToast(getErrorMessage(err, "Failed to load Live Darshan streams."));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showToast]);

  useEffect(() => {
    if (!selectedStreamId) return;
    let cancelled = false;
    Promise.all([
      AdminService.fetchDarshanMessagesFromApi(selectedStreamId, { limit: 60 }),
      AdminService.fetchDarshanModerationLogsFromApi(selectedStreamId, 30),
    ])
      .then(([msgRes, logList]) => {
        if (cancelled) return;
        setMessages(msgRes.messages);
        setLogs(logList);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          showToast(getErrorMessage(err, "Failed to load stream chat & logs."));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedStreamId, showToast]);

  useEffect(() => {
    if (!selectedStreamId) return;
    const socket = getDarshanSocket();

    const join = () => socket.emit("darshan:join", { streamId: selectedStreamId });
    if (socket.connected) join();
    socket.on("connect", join);

    const onNewMsg = (msg: AdminDarshanMessage) => {
      if (msg.streamId !== selectedStreamId) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onModerated = (payload: {
      streamId: string;
      messageId: string;
      moderationStatus: AdminDarshanMessage["moderationStatus"];
    }) => {
      if (payload.streamId !== selectedStreamId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.messageId ? { ...m, moderationStatus: payload.moderationStatus } : m,
        ),
      );
    };
    const onViewerUpdate = (payload: { streamId: string; viewerCount: number }) => {
      if (payload.streamId !== selectedStreamId) return;
      setStreams((prev) =>
        prev.map((s) => (s.id === payload.streamId ? { ...s, viewerCount: payload.viewerCount } : s)),
      );
    };

    socket.on("chat:new", onNewMsg);
    socket.on("chat:moderated", onModerated);
    socket.on("viewer:update", onViewerUpdate);

    return () => {
      if (socket.connected) socket.emit("darshan:leave", { streamId: selectedStreamId });
      socket.off("connect", join);
      socket.off("chat:new", onNewMsg);
      socket.off("chat:moderated", onModerated);
      socket.off("viewer:update", onViewerUpdate);
    };
  }, [selectedStreamId]);

  const handleSelectStream = (s: AdminDarshanStream) => {
    setSelectedStreamId(s.id);
    setFormState(toFormState(s));
  };

  const handleSaveStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStreamId) return;
    setIsSaving(true);
    try {
      const updated = await AdminService.updateDarshanStreamInApi(selectedStreamId, {
        title: formState.title,
        templeName: formState.templeName,
        location: formState.location,
        deity: formState.deity,
        currentAarti: formState.currentAarti || null,
        description: formState.description || null,
        thumbnailUrl: formState.thumbnailUrl || null,
        playbackId: formState.playbackId || null,
        streamUrl: formState.streamUrl || null,
        scheduledAt: formState.scheduledAt ? new Date(formState.scheduledAt).toISOString() : null,
        isFeatured: formState.isFeatured,
        isActive: formState.isActive,
        aartiSchedule: formState.aartiSchedule,
      });
      setStreams((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showToast("Darshan stream settings and schedule saved.");
      await refreshMessagesAndLogs(selectedStreamId);
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Failed to update stream."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleStatusChange = async (status: "LIVE" | "SCHEDULED" | "OFFLINE" | "ENDED") => {
    if (!selectedStreamId) return;
    try {
      const updated = await AdminService.updateDarshanStreamStatusInApi(selectedStreamId, {
        status,
        currentAarti: formState.currentAarti || null,
        playbackId: formState.playbackId || null,
        streamUrl: formState.streamUrl || null,
      });
      setStreams((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      showToast(`Stream status updated to ${status}.`);
      await refreshMessagesAndLogs(selectedStreamId);
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Failed to change stream status."));
    }
  };

  const handleModerateMessage = async (
    messageId: string,
    action: "DELETE_MESSAGE" | "HIDE_MESSAGE" | "RESTORE_MESSAGE",
  ) => {
    try {
      await AdminService.moderateDarshanMessageInApi(messageId, action, "Moderated via Admin Portal");
      showToast(`Message updated (${action}).`);
      if (selectedStreamId) await refreshMessagesAndLogs(selectedStreamId);
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Failed to moderate message."));
    }
  };

  const handleModerateParticipant = async (
    msg: AdminDarshanMessage,
    action: "MUTE_USER" | "UNMUTE_USER" | "BLOCK_USER",
  ) => {
    if (!selectedStreamId) return;
    if (!msg.userId && !msg.guestSessionId) {
      showToast("Participant identifier unavailable for this message.");
      return;
    }
    try {
      await AdminService.moderateDarshanParticipantInApi(selectedStreamId, {
        ...(msg.userId ? { targetUserId: msg.userId } : { targetGuestSessionId: msg.guestSessionId || undefined }),
        action,
        durationMinutes: action === "MUTE_USER" ? 30 : undefined,
        reason: `Admin action from Live Darshan console (${action})`,
      });
      showToast(`Participant ${action.toLowerCase().replace("_", " ")} applied.`);
      await refreshMessagesAndLogs(selectedStreamId);
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Failed to apply participant moderation."));
    }
  };

  const addScheduleRow = () => {
    setFormState((prev) => ({
      ...prev,
      aartiSchedule: [...prev.aartiSchedule, { name: "New Aarti", time: "06:00 PM", active: false }],
    }));
  };

  const updateScheduleRow = (idx: number, patch: Partial<AartiRow>) => {
    setFormState((prev) => ({
      ...prev,
      aartiSchedule: prev.aartiSchedule.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }));
  };

  const removeScheduleRow = (idx: number) => {
    setFormState((prev) => ({
      ...prev,
      aartiSchedule: prev.aartiSchedule.filter((_, i) => i !== idx),
    }));
  };

  return (
    <div className="space-y-6 pb-12">
      <AdminToast message={toastMsg} onClose={() => setToastMsg(null)} />

      <AdminPageHeader
        title="Live Darshan & Chat Moderation"
        subtitle="Manage temple livestream status, Aarti schedules, playback sources, and real-time devotee chat moderation."
        actions={
          <button
            type="button"
            onClick={() => {
              refreshStreams();
              if (selectedStreamId) refreshMessagesAndLogs(selectedStreamId);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-800 text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
            <span>Refresh</span>
          </button>
        }
      />

      {isLoading ? (
        <div className="p-12 flex flex-col items-center justify-center bg-white rounded-2xl border border-stone-200">
          <Loader2 className="w-8 h-8 text-amber-600 animate-spin mb-2" />
          <p className="text-sm font-semibold text-stone-700">Loading Live Darshan streams...</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {streams.map((s) => {
              const active = s.id === selectedStreamId;
              const isLive = s.status === "LIVE";
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleSelectStream(s)}
                  className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    active
                      ? "bg-white border-amber-500 ring-2 ring-amber-500/20 shadow-sm"
                      : "bg-white/80 border-stone-200 hover:border-amber-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        isLive
                          ? "bg-red-50 text-red-700 border border-red-200"
                          : s.status === "SCHEDULED"
                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                            : "bg-stone-100 text-stone-600 border border-stone-200"
                      }`}
                    >
                      <Radio className="w-3 h-3" />
                      {s.status}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-stone-500 font-medium">
                      <Users className="w-3.5 h-3.5 text-amber-600" />
                      {s.viewerCount ?? 0}
                    </span>
                  </div>
                  <h3 className="font-semibold text-stone-900 text-sm truncate">{s.templeName}</h3>
                  <p className="text-xs text-stone-500 truncate mt-0.5">{s.title}</p>
                </button>
              );
            })}
          </div>

          {selectedStream && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSaveStream}
                className="lg:col-span-6 bg-white rounded-2xl border border-stone-200 p-5 space-y-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">Stream Broadcast Controls</h2>
                    <p className="text-xs text-stone-500">Slug: {selectedStream.slug}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleStatusChange("LIVE")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Go Live
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStatusChange("SCHEDULED")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      Scheduled
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStatusChange("OFFLINE")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-stone-700 hover:bg-stone-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Stop / Offline
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Temple Name</label>
                    <input
                      value={formState.templeName}
                      onChange={(e) => setFormState({ ...formState, templeName: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Stream Title</label>
                    <input
                      value={formState.title}
                      onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Location</label>
                    <input
                      value={formState.location}
                      onChange={(e) => setFormState({ ...formState, location: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Deity</label>
                    <input
                      value={formState.deity}
                      onChange={(e) => setFormState({ ...formState, deity: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Current Aarti</label>
                    <input
                      value={formState.currentAarti}
                      onChange={(e) => setFormState({ ...formState, currentAarti: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Next Scheduled Time</label>
                    <input
                      type="datetime-local"
                      value={formState.scheduledAt}
                      onChange={(e) => setFormState({ ...formState, scheduledAt: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Mux Playback ID (Optional)</label>
                    <input
                      value={formState.playbackId}
                      onChange={(e) => setFormState({ ...formState, playbackId: e.target.value })}
                      placeholder="e.g. mux-playback-id"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">Authorized Stream URL (Optional)</label>
                    <input
                      value={formState.streamUrl}
                      onChange={(e) => setFormState({ ...formState, streamUrl: e.target.value })}
                      placeholder="https://..."
                      className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={formState.description}
                    onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 bg-stone-50 focus:bg-white"
                  />
                </div>

                <div className="space-y-2 pt-2 border-t border-stone-100">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-800">Today&apos;s Aarti Schedule</span>
                    <button
                      type="button"
                      onClick={addScheduleRow}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Slot
                    </button>
                  </div>
                  {formState.aartiSchedule.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        value={row.name}
                        onChange={(e) => updateScheduleRow(idx, { name: e.target.value })}
                        placeholder="Aarti name"
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-stone-200"
                      />
                      <input
                        value={row.time}
                        onChange={(e) => updateScheduleRow(idx, { time: e.target.value })}
                        placeholder="05:30 AM"
                        className="w-28 px-2.5 py-1.5 text-xs rounded-lg border border-stone-200"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] text-stone-600">
                        <input
                          type="checkbox"
                          checked={row.active}
                          onChange={(e) => updateScheduleRow(idx, { active: e.target.checked })}
                        />
                        Active
                      </label>
                      <button
                        type="button"
                        onClick={() => removeScheduleRow(idx)}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700">
                    <input
                      type="checkbox"
                      checked={formState.isFeatured}
                      onChange={(e) => setFormState({ ...formState, isFeatured: e.target.checked })}
                    />
                    Featured on Home &amp; Live Darshan
                  </label>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-2xs cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSaving ? "Saving..." : "Save Stream Details"}</span>
                  </button>
                </div>
              </form>

              <div className="lg:col-span-6 bg-white rounded-2xl border border-stone-200 p-5 flex flex-col shadow-2xs">
                <div className="flex items-center justify-between pb-3 border-b border-stone-100 mb-3">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900">Live Chat Moderation</h2>
                    <p className="text-xs text-stone-500">
                      Delete/hide messages or mute/block abusive participants
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                    {messages.length} messages
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto max-h-[420px] space-y-2.5 pr-1">
                  {messages.length === 0 ? (
                    <p className="text-xs text-stone-500 py-8 text-center">
                      No chat messages recorded for this stream yet.
                    </p>
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-xl border text-xs ${
                          msg.moderationStatus !== "VISIBLE"
                            ? "bg-stone-50 border-stone-200 opacity-60"
                            : "bg-white border-stone-200"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-stone-900">{msg.author}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                              {msg.isGuest ? "Guest" : "Member"}
                            </span>
                            {msg.moderationStatus !== "VISIBLE" && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                                {msg.moderationStatus}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-stone-400">
                            {new Date(msg.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="text-stone-700 mb-2">{msg.message}</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {msg.moderationStatus === "VISIBLE" ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleModerateMessage(msg.id, "HIDE_MESSAGE")}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium cursor-pointer"
                              >
                                <EyeOff className="w-3 h-3" /> Hide
                              </button>
                              <button
                                type="button"
                                onClick={() => handleModerateMessage(msg.id, "DELETE_MESSAGE")}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-medium cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" /> Delete
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleModerateMessage(msg.id, "RESTORE_MESSAGE")}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-medium cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" /> Restore
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleModerateParticipant(msg, "MUTE_USER")}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-medium cursor-pointer"
                          >
                            <VolumeX className="w-3 h-3" /> Mute 30m
                          </button>
                          {msg.userId && (
                            <button
                              type="button"
                              onClick={() => handleModerateParticipant(msg, "BLOCK_USER")}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-medium cursor-pointer"
                            >
                              <Ban className="w-3 h-3" /> Block User
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs">
            <div className="flex items-center gap-2 pb-3 border-b border-stone-100 mb-3">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-bold text-stone-900">Moderation Audit Log</h2>
            </div>
            {logs.length === 0 ? (
              <p className="text-xs text-stone-500">No moderation actions recorded for this stream.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-500">
                      <th className="py-2 pr-4 font-semibold">Time</th>
                      <th className="py-2 pr-4 font-semibold">Action</th>
                      <th className="py-2 pr-4 font-semibold">Moderator</th>
                      <th className="py-2 pr-4 font-semibold">Reason / Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-4 text-stone-500 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4 font-semibold text-stone-900">{log.action}</td>
                        <td className="py-2 pr-4 text-stone-700">
                          {log.moderator
                            ? `${log.moderator.firstName} ${log.moderator.lastName}`
                            : "Admin"}
                        </td>
                        <td className="py-2 pr-4 text-stone-600">{log.reason || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
