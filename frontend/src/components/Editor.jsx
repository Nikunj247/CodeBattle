import { lazy, Suspense } from 'react';

const LocalEditor = lazy(async () => {
  const [{ default: Editor, loader }, monaco, { default: Worker }] = await Promise.all([
    import('@monaco-editor/react'),
    import('./monaco.js'),
    import('monaco-editor/editor/editor.worker.js?worker'),
  ]);
  self.MonacoEnvironment = { getWorker: () => new Worker() };
  loader.config({ monaco });
  return { default: Editor };
});

export default function Editor(props) {
  return (
    <Suspense fallback={<p role="status">Loading editor…</p>}>
      <LocalEditor {...props} />
    </Suspense>
  );
}
