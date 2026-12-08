import type {
  AuthActivity,
  AuthActivitySnapshot,
} from "../runtime/auth_activity";

export function AuthBrowserConfirmation({
  activity,
  job,
}: {
  activity: AuthActivity;
  job: AuthActivitySnapshot;
}) {
  if (job.phase !== "waiting" || job.browserStage !== "waiting") return null;
  return (
    <button
      className="btn btn-primary"
      onClick={() => void activity.confirmBrowser(job.attemptId)}
    >
      已在浏览器完成登录
    </button>
  );
}
