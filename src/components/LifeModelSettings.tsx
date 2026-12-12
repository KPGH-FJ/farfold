import { STRINGS } from "../runtime/strings";
import { SETTINGS_PRESENTATION } from "../runtime/settings_presentation_strings";
import "../lifemodel-settings.css";
export function LifeModelSettings() {
  const P = SETTINGS_PRESENTATION.life;
  return (
    <div className="lifemodel-page">
      <header className="general-heading">
        <h1>{STRINGS.lifemodel.heading}</h1>
      </header>
      <section className="lifemodel-boundary">
        <h2>{P.title}</h2>
        <p>Farfold 当前不会采集工作偏好，也不会把偏好用于对话。</p>
        <details className="lifemodel-principles">
          <summary>未来启用的使用规则</summary>
          <dl>
            {P.principles.map(({ title, text }) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>
    </div>
  );
}
