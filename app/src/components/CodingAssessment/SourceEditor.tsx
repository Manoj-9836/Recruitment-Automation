import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution";
import "monaco-editor/esm/vs/basic-languages/java/java.contribution";
import "monaco-editor/esm/vs/basic-languages/sql/sql.contribution";

loader.config({ monaco });

export default function SourceEditor({language, code, onChange, disabled}: {
  language:string; code:string; onChange:(v:string)=>void; disabled:boolean;
}) {
  const editorLanguage = language === "c" ? "cpp" : language;
  return <Editor language={editorLanguage} value={code} theme="vs-dark" onChange={v=>onChange(v ?? "")}
    options={{ariaLabel:"Solution editor", automaticLayout:true, readOnly:disabled, minimap:{enabled:false},
      scrollbar:{vertical:"hidden",horizontal:"hidden",verticalScrollbarSize:0,horizontalScrollbarSize:0},
      tabSize:4, fontSize:14, lineHeight:23, padding:{top:14}, scrollBeyondLastLine:false,
      wordWrap:"on", overviewRulerLanes:0, folding:false, fixedOverflowWidgets:true}}/>;
}
