import { ReactNode } from "react";
import { HydrationBoundary, QueryClient, dehydrate } from "@tanstack/react-query";

import { getWorkspaceBootstrapServer } from "@/features/workspaces/server/bootstrap";
import { queryKeys } from "@/lib/query-keys";

interface WorkspaceIdLayoutProps {
  children: ReactNode;
  params: { workspaceId: string };
}

/**
 * Prefetches the consolidated workspace bootstrap payload on the server and hydrates
 * TanStack Query v5 so Sidebar, Navbar, Kanban, and Dashboard render the exact role
 * and archetype (DEFAULT vs COLLEGE) on first paint with zero hydration flicker.
 */
export default async function WorkspaceIdLayout({
  children,
  params,
}: WorkspaceIdLayoutProps) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
      },
    },
  });

  await queryClient.prefetchQuery({
    queryKey: queryKeys.workspaces.bootstrap(params.workspaceId),
    queryFn: () => getWorkspaceBootstrapServer(params.workspaceId),
  });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {children}
    </HydrationBoundary>
  );
}
