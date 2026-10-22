import { useEffect, useState } from "react";
import { LuFileMinus, LuFilePen, LuFilePlus } from "react-icons/lu";
import type { ChangeManifest } from "../api/types";

/** File list with change bars plus a unified diff for the selected file. */
export function DiffViewer({ manifest }: { manifest: ChangeManifest }) {
  const [sel, setSel] = useState(0);
  useEffect(() => setSel(0), [manifest]);
  const files = manifest.changes;
  const maxLines = Math.max(1, ...files.map((f) => f.insertions + f.deletions));
  const file = files[sel];

  return (
    <div className="diff">
      <ul className="diff__files">
        {files.map((f, i) => {
          const Icon = f.change_type === "added" ? LuFilePlus : f.change_type === "deleted" ? LuFileMinus : LuFilePen;
          return (
            <li key={f.file_path}>
              <button className={`diff__file ${i === sel ? "is-sel" : ""}`} onClick={() => setSel(i)}>
                <Icon className={`diff__ficon is-${f.change_type}`} aria-label={f.change_type} />
                <span className="diff__fname">{f.file_path}</span>
                <span className="diff__bar" aria-label={`${f.insertions} added, ${f.deletions} removed`}>
                  <span className="diff__ins" style={{ width: `${(f.insertions / maxLines) * 100}%` }} />
                  <span className="diff__del" style={{ width: `${(f.deletions / maxLines) * 100}%` }} />
                </span>
                <span className="diff__count">+{f.insertions}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <pre className="diff__code" aria-label={file ? `Diff of ${file.file_path}` : "Diff"}>
        {file?.diff
          .split("\n")
          .filter((l) => !l.startsWith("diff --git") && !l.startsWith("index ") && !l.startsWith("new file mode"))
          .map((l, i) => (
            <span key={i} className={`dl ${l.startsWith("+++") || l.startsWith("---") ? "dl--meta" : l.startsWith("+") ? "dl--ins" : l.startsWith("-") ? "dl--del" : l.startsWith("@@") ? "dl--hunk" : ""}`}>
              {l || " "}
              {"\n"}
            </span>
          ))}
      </pre>
    </div>
  );
}
