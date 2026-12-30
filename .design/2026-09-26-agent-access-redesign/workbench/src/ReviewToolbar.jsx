import React from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
export default function ReviewToolbar({ pendingSend, setModal, storageIssue }) {
  return (
    <div className="v2-review-bar">
      <div>
        <strong>
          FARFOLD <span className="review-version">07</span>
        </strong>
        <span>全产品改版 · 模拟数据</span>
      </div>
      <div>
        <button
          className="review-guide-trigger"
          onClick={() => setModal("guide")}
        >
          改版导览
        </button>
        <a
          className="review-guide-trigger"
          href="./compute.html"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: "inherit", textDecoration: "none", padding: "4px 7px" }}
        >
          算力与自动选择
        </a>
        <button disabled={pendingSend} onClick={() => setModal("examples")}>
          载入示例
        </button>
        <button onClick={() => setModal("review")}>设计说明</button>
        <button onClick={() => setModal("feedback")}>反馈</button>
        <button
          title={
            storageIssue
              ? "保存失败，请先复制内容"
              : "模拟关闭并重新打开；不会自动发送"
          }
          disabled={storageIssue}
          onClick={() => location.reload()}
        >
          重启演示
        </button>
        <button aria-label="重置演示" onClick={() => setModal("reset")}>
          <ArrowCounterClockwise size={14} />
        </button>
      </div>
    </div>
  );
}
