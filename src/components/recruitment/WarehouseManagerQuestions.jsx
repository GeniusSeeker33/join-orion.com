import { questionsForWarehouseManagerVersion, warehouseManagerQuestions } from "./warehouseManagerQuestions.js";

export default function WarehouseManagerQuestions({ answers, onChange }) {
  return (
    <section className="mt-6 space-y-5" aria-labelledby="warehouse-screening-heading">
      <h3 id="warehouse-screening-heading" className="text-lg font-bold text-white">Warehouse Manager screening questions</h3>
      <p className="text-sm text-white/75">Please answer all 10 questions. Allow about five minutes.</p>
      {warehouseManagerQuestions.map(question => {
        const value = answers[question.id];
        if (question.type === "written") return (
          <label key={question.id} className="block space-y-2">
            <span className="block font-semibold">{question.prompt}</span>
            <span className="block text-sm text-white/75">{question.guidance}</span>
            <textarea className="w-full rounded border border-white/20 bg-slate-900 p-3"
              rows={5} maxLength={question.maxLength} required
              value={value ?? ""} onChange={event => onChange(question.id, event.target.value)} />
          </label>
        );
        const multi = question.type === "multiple_select";
        const selected = Array.isArray(value) ? value : [];
        const options = question.type === "yes_no" ? [{ id: true, label: "Yes" }, { id: false, label: "No" }] : question.options;
        return (
          <fieldset key={question.id} className="rounded border border-white/20 p-3">
            <legend className="px-1 font-semibold">{question.prompt}</legend>
            {options.map(option => (
              <label key={String(option.id)} className="flex items-start gap-2 py-1.5">
                <input className="mt-1 accent-amber-400" name={`warehouse-${question.id}`}
                  type={multi ? "checkbox" : "radio"} required={!multi}
                  checked={multi ? selected.includes(option.id) : value === option.id}
                  onChange={event => {
                    if (!multi) return onChange(question.id, option.id);
                    if (!event.target.checked) return onChange(question.id, selected.filter(id => id !== option.id));
                    onChange(question.id, option.id === question.exclusiveOptionId
                      ? [option.id] : [...selected.filter(id => id !== question.exclusiveOptionId), option.id]);
                  }} />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
        );
      })}
    </section>
  );
}

export function WarehouseManagerAnswerSummary({ screening }) {
  const questions = questionsForWarehouseManagerVersion(screening?.warehouse_manager_version);
  if (!questions || !screening?.answers) {
    return <p className="mt-2 text-sm text-white/80">No Warehouse Manager screening answers submitted.</p>;
  }
  return (
    <dl className="mt-3 space-y-3 text-sm">
      {questions.map(question => {
        const answer = screening.answers[question.id];
        let label;
        if (question.type === "yes_no" && typeof answer === "boolean") label = answer ? "Yes" : "No";
        if (question.type === "written" && typeof answer === "string") label = answer;
        if (question.type === "multiple_select" && Array.isArray(answer)) {
          label = question.options.filter(option => answer.includes(option.id)).map(option => option.label).join(", ");
        }
        if (question.type === "single_choice") label = question.options.find(option => option.id === answer)?.label;
        return <div key={question.id}>
          <dt className="font-semibold">{question.prompt}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-white/80">{label || "No answer recorded."}</dd>
        </div>;
      })}
    </dl>
  );
}
