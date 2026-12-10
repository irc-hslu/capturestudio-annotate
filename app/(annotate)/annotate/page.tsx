"use client";

import {useEffect, useMemo, useState} from "react";
import {useSearchParams} from "next/navigation";
import {toast} from "sonner";

import {useSession} from "@/store/useSession";
import {useEditor} from "@/store/useEditor";

import {AppShell} from "@/components/layout/AppShell";
import {ClassSidebar} from "@/components/sidebar/ClassSidebar";
import {CameraGrid} from "@/components/grid/CameraGrid";
import {ImageEditor} from "@/components/editor/ImageEditor";

import {Button} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import type {CamInfo} from "@/types/session";
import {TimestampStrip} from "@/components/timeline/TimestampStrip";

type SessionOpenResp = {
    cams: CamInfo[];
    maxFrames?: number;
};

function clampInt(n: number, lo: number, hi: number) {
    return Math.min(Math.max(lo, Math.floor(n)), hi);
}

export default function AnnotatePage() {
    const search = useSearchParams();
    // Fall back to the session already open in this tab, so navigating to /annotate without the query keeps it.
    const initialSession =
        search.get("session") || useSession.getState().sessionPath || process.env.NEXT_PUBLIC_SESSION_PATH || "";

    const [loading, setLoading] = useState(false);
    const [ready, setReady] = useState(false);
    const [pendingRemove, setPendingRemove] = useState<number | null>(null);

    const {
        sessionPath,
        cams,
        selectedCamIdx,
        tIndex,
        setSessionPath,
        setCams,
        setSelectedCamIdx,
        setTIndex,
        reset: resetSession,
    } = useSession();

    const {rotation} = useEditor();

    // timeline time steps + max frames
    const [offsets, setOffsets] = useState<number[]>([0]);
    const [maxFrames, setMaxFrames] = useState<number>(0);

    useEffect(() => {
        if (!initialSession) {
            resetSession();
            setReady(false);
            return;
        }
        setLoading(true);
        const controller = new AbortController();
        (async () => {
            try {
                const res = await fetch("/api/session", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({sessionPath: initialSession}),
                    signal: controller.signal,
                });
                const data: SessionOpenResp & { error?: string } = await res.json();
                if (!res.ok) {
                    resetSession();
                    setReady(false);
                    toast.error(data?.error ?? "Failed to open session");
                    setLoading(false);
                    return;
                }
                const loadedCams = Array.isArray(data.cams) ? data.cams : [];
                setSessionPath(initialSession);
                setCams(loadedCams);
                setTIndex(0);
                setSelectedCamIdx(null);

                // The timeline spans the longest camera; shorter cameras clamp to their last frame.
                const camNumFrames = loadedCams.map((c: any) => Number(c?.numFrames ?? 0));
                const inferredMaxFrames = camNumFrames.length ? Math.max(...camNumFrames) : 0;
                setMaxFrames(Math.max(0, Number(data.maxFrames ?? inferredMaxFrames ?? 0)));

                // Restore every time step that already has detections or masks on disk, plus t=0.
                const annotated = loadedCams.flatMap((c: any) => (Array.isArray(c?.annotatedT) ? c.annotatedT : []));
                setOffsets(Array.from(new Set<number>([0, ...annotated])).sort((a, b) => a - b));

                setReady(true);
                setLoading(false);
                toast.success("Session loaded.");

                // Detections on frames that no time step shows stay on disk but cannot be displayed.
                const orphans = loadedCams
                    .filter((c: any) => Number(c?.offTimelineDetections) > 0)
                    .map((c: any) => `cam${String(c.idx).padStart(2, "0")}: ${c.offTimelineDetections}`);
                if (orphans.length) {
                    toast.warning(`Saved detections on frames outside the timeline (not shown): ${orphans.join(", ")}`);
                }
            } catch (e: any) {
                if (controller.signal.aborted) return;
                resetSession();
                setReady(false);
                setLoading(false);
                toast.error(String(e?.message ?? e));
            }
        })();
        return () => controller.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialSession]);

    const currentCam: CamInfo | null = useMemo(() => {
        if (selectedCamIdx == null) return null;
        return cams.find((c) => c.idx === selectedCamIdx) ?? null;
    }, [cams, selectedCamIdx]);

    return (
        <AppShell
            sidebar={<ClassSidebar/>}
            headerRight={
                <div className="text-sm text-muted-foreground">
                    {sessionPath ? `Session: ${sessionPath}` : "No session"}
                </div>
            }
            footer={
                <div className="w-full px-4 py-3">
                    <TimestampStrip
                        offsets={offsets}
                        selectedOffset={tIndex}
                        onSelect={(off) => {
                            // Shorter cameras clamp to their last frame, as in the grid.
                            const n = Number((currentCam as any)?.numFrames ?? 0);
                            setTIndex(n > 0 ? clampInt(off, 0, n - 1) : off);
                        }}
                        onAdd={(off) => setOffsets(Array.from(new Set([...offsets, off])).sort((a, b) => a - b))}
                        onRemove={(off) => {
                            if (offsets.length > 1) setPendingRemove(off);
                        }}
                        maxOffset={Math.max(0, maxFrames - 1)}
                    />

                    <div className="overflow-x-hidden overflow-y-auto max-h-[40vh]">
                        <CameraGrid
                            sessionPath={sessionPath}
                            cams={cams}
                            offsets={offsets}
                            activeCamIdx={selectedCamIdx ?? undefined}
                            activeT={tIndex}
                            onOpen={(camIdx, t) => {
                                setSelectedCamIdx(camIdx);
                                setTIndex(t);
                            }}
                        />
                    </div>

                    <Dialog open={pendingRemove != null} onOpenChange={(o) => !o && setPendingRemove(null)}>
                        <DialogContent className="max-w-md">
                            <DialogHeader>
                                <DialogTitle>Remove t={pendingRemove} from the timeline?</DialogTitle>
                            </DialogHeader>
                            <div className="py-2 text-sm text-muted-foreground">
                                Only the time step is removed from the strip. Annotations at this time step stay on disk,
                                and an annotated time step comes back when the session is reopened.
                            </div>
                            <DialogFooter>
                                <Button variant="outline" onClick={() => setPendingRemove(null)}>
                                    Cancel
                                </Button>
                                <Button
                                    onClick={() => {
                                        setOffsets(offsets.filter((o) => o !== pendingRemove));
                                        setPendingRemove(null);
                                    }}
                                >
                                    Remove
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </div>
            }
        >
            <div className="h-full w-full overflow-hidden">
                {!ready ? (
                    <div className="h-full flex items-center justify-center">
                        <Card className="p-6">
                            {loading ? "Loading session…" : "Provide ?session=/abs/path or NEXT_PUBLIC_SESSION_PATH"}
                        </Card>
                    </div>
                ) : (
                    <div className="h-full">
                        {currentCam ? (
                            <ImageEditor
                                key={`${sessionPath}-${currentCam.idx}-${tIndex}-${rotation}`}
                                sessionPath={sessionPath}
                                cam={currentCam}
                                t={tIndex}
                            />
                        ) : (
                            <div
                                className="h-[360px] flex items-center justify-center border rounded-md text-sm text-muted-foreground">
                                Select a camera tile from the timeline below.
                            </div>
                        )}
                    </div>
                )}
            </div>
        </AppShell>
    );
}