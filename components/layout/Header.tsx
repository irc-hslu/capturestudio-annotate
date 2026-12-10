"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useSession } from "@/store/useSession";

export function Header({ right, leftControl }: { right?: ReactNode; leftControl?: ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const sessionPath = useSession((s) => s.sessionPath);
    const current = pathname?.startsWith("/annotate") ? "annotate" : "home";
    return (
        <div className="border-b bg-background">
            <div className="h-12 max-w-7xl mx-auto flex items-center justify-between px-4">
                <div className="flex items-center gap-2 min-w-0">
                    {leftControl}
                    <div className="font-semibold">HSLU Capturestudio Annotator</div>
                </div>
                <div className="flex items-center gap-4 min-w-0">
                    {right}
                    <Tabs
                        value={current}
                        onValueChange={(v) => {
                            if (v !== "annotate") router.push("/");
                            else router.push(sessionPath ? `/annotate?session=${encodeURIComponent(sessionPath)}` : "/annotate");
                        }}
                    >
                        <TabsList>
                            <TabsTrigger value="home">Home</TabsTrigger>
                            <TabsTrigger value="annotate">Annotate</TabsTrigger>
                        </TabsList>
                    </Tabs>
                </div>
            </div>
        </div>
    );
}