import { Link } from "react-router";
import { useTranslation } from "react-i18next";

// 本番（Cloudflare Pages）の未知パスは public/404.html が返るため、
// ここに来るのは dev サーバーの SPA フォールバック等の場合のみ。
export const NotFoundPage = () => {
  const { t } = useTranslation();
  return (
    <main style={{ padding: "3rem 1rem", textAlign: "center" }}>
      <h1>{t("notFound.title")}</h1>
      <Link to="/">{t("notFound.backToTop")}</Link>
    </main>
  );
};
