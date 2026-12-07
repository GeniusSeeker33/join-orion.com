const choice = (id, prompt, options) => ({
  id, prompt, type: "single_choice", required: true,
  options: options.map(([id, label]) => ({ id, label })),
});

const compatibility = (id, prompt) => ({
  id, prompt, type: "yes_no", required: true, group: "Position compatibility",
});

const warehouseManagerQuestionsV1 = [
    choice("management_experience", "How many years of warehouse management experience do you have?", [
      ["under_five", "Less than 5 years"],
      ["five_to_seven", "5–7 years"],
      ["eight_to_ten", "8–10 years"],
      ["over_ten", "More than 10 years"],
    ]),
    choice("operational_scaling", "Which best describes your warehouse management experience?", [
      ["mature", "Managed an established, mature warehouse operation."],
      ["improved", "Managed an established operation and implemented significant improvements."],
      ["transformed", "Transformed a growing, largely manual operation into a structured, scalable operation."],
      ["built", "Built or substantially expanded a warehouse operation, including people, systems and processes."],
    ]),
    {
      ...choice("modernization", "Which initiatives have you personally led from planning through implementation? Select all that apply.", [
        ["layout", "Warehouse layout and space optimization"],
        ["scanning", "Handheld scanning or barcode technology"],
        ["wms_erp", "WMS or ERP implementation"],
        ["training", "Employee training during technology transitions"],
        ["labor", "Labor planning and productivity measurement"],
        ["workflow", "Picking, packing or shipping workflow redesign"],
        ["leaders", "Development of supervisors and team leaders"],
        ["expansion", "Warehouse expansion to accommodate growth"],
        ["roi", "Technology investments supported by ROI analysis"],
        ["none", "None of the above"],
      ]),
      type: "multiple_select", exclusiveOptionId: "none",
    },
    choice("operational_priorities", "You inherit a warehouse with 35 employees, increasing order volume and inconsistent processes. What would be your first priority?", [
      ["standardize", "Establish standardized operating procedures across all departments."],
      ["automation", "Evaluate new automation and technology."],
      ["baseline", "Observe operations, establish performance baselines and identify the biggest constraints."],
      ["structure", "Evaluate the organizational structure and supervisory needs."],
      ["targets", "Establish individual productivity targets and accountability."],
    ]),
    choice("business_judgment", "Ownership agrees with a technology investment you recommend but needs to postpone it for six months. How would you respond?", [
      ["immediate", "Continue building the business case for immediate approval."],
      ["redirect", "Redirect attention to other operational priorities."],
      ["interim", "Develop an interim solution using existing resources, measure results and revisit the investment."],
      ["alternatives", "Explore alternative vendors and financing options."],
      ["adjust", "Document the limitations and adjust performance expectations."],
    ]),
    {
      id: "transformation", type: "written", required: true, maxLength: 1500,
      prompt: "Tell us about a warehouse operation you helped scale or transform. What was the starting point, what did you personally implement, and what measurable results did you achieve?",
      guidance: "Please respond in approximately 3–5 sentences. Approximate performance figures are welcome.",
    },
    choice("change_leadership", "Orion is transitioning to cloud-based Microsoft Dynamics 365 Business Central and plans to introduce handheld scanning technology in March 2027. Some experienced employees are resistant to changing their established processes. How would you approach this?", [
      ["immediate", "Require all employees to follow the new processes immediately after training."],
      ["preferred", "Allow experienced employees to continue using their preferred methods."],
      ["involve", "Involve key employees in testing, provide hands-on training and establish measurable adoption milestones."],
      ["delegate", "Delegate implementation and employee training to the technology vendor."],
      ["extend", "Extend the transition until all employees are comfortable."],
    ]),
    compatibility("salary_alignment", "Does the annual salary range of $75,000–$85,000 align with your compensation expectations?"),
    compatibility("on_site", "Can you work on-site in Jeffersonville, Indiana?"),
    compatibility("schedule_alignment", "Can you work Monday–Friday, 8 AM–5:30 PM?"),

];

const currentVersion = 2;

const updatedPrompts = {
  business_judgment: "Ownership sees the value in an investment you recommend, but it isn’t a priority right now. How would you respond?",
  change_leadership: "When a warehouse introduces a new system or process, how would you help the team learn and adopt the change?",
};

export const warehouseManagerQuestions = warehouseManagerQuestionsV1.map(question =>
  updatedPrompts[question.id] ? { ...question, prompt: updatedPrompts[question.id] } : question
);

export function questionsForWarehouseManagerVersion(version) {
  if (version === 1) return warehouseManagerQuestionsV1;
  if (version === currentVersion) return warehouseManagerQuestions;
  return null;
}

export function warehouseManagerAnswers(values) {
  const answers = {};
  for (const question of warehouseManagerQuestions) {
    const value = values[question.id];
    if (question.type === "written") {
      if (typeof value !== "string" || !value.trim() || value.trim().length > question.maxLength) return null;
      answers[question.id] = value.trim();
    } else if (question.type === "yes_no") {
      if (typeof value !== "boolean") return null;
      answers[question.id] = value;
    } else if (question.type === "multiple_select") {
      if (!Array.isArray(value) || !value.length || new Set(value).size !== value.length ||
        !value.every(id => question.options.some(option => option.id === id)) ||
        (value.includes(question.exclusiveOptionId) && value.length !== 1)) return null;
      answers[question.id] = value;
    } else {
      if (!question.options.some(option => option.id === value)) return null;
      answers[question.id] = value;
    }
  }
  return { warehouse_manager_version: currentVersion, answers };
}
