import { createBrowserRouter } from "react-router";
import { PPHuntPageV2 } from "../../feature/player-search/pages/PPHuntPageV2";
import { NotFoundPage } from "./NotFoundPage";

export const router = createBrowserRouter([
  {
    path: "/",
    Component: PPHuntPageV2,
  },
  {
    path: "/replay",
    // ルート単位のコード分割で、トップの初期バンドルを重くしない。
    lazy: async () => {
      const module =
        await import("../../feature/replay-analysis/pages/ReplayAnalysisPage");
      return { Component: module.ReplayAnalysisPage };
    },
  },
  {
    path: "*",
    Component: NotFoundPage,
  },
]);
