// The report-editor probe's two spec files, and nothing else. They sit outside the
// default include because rows owned by open tasks fail by design; the probe
// (scripts/editor-probe.mjs) turns those into KNOWN rather than a red suite.
import base from './vitest.config';

export default {
    ...base,
    test: { ...base.test, include: ['eval/reportEditor.probe.ts', 'eval/reportEditor.ui.probe.tsx'] },
};
