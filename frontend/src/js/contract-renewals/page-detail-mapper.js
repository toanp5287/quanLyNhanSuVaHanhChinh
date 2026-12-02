export const first = (value) =>
  (Array.isArray(value?.items) ? value.items[0] : null) || {};

export const buildItem = (data, contractId) => {
  const contract = first(data.groups?.current_contract);
  const employee = first(data.groups?.employee_profile);
  const current = first(data.groups?.processing_history?.current_case);
  return {
    can_create_case: Boolean(data.can_create_case),
    contract: {
      id: contractId,
      contract_code: contract.contract_code,
      contract_type: contract.contract_type,
      start_date: contract.start_date,
      end_date: contract.end_date,
      status: contract.status ?? contract.contract_status,
    },
    employee: {
      id: data.employee_id,
      employee_code: employee.employee_code,
      full_name: employee.full_name,
      hire_date: employee.hire_date,
      work_status: employee.work_status,
    department_name: employee.department_name || employee.department?.name || null,
    position_name: employee.position_name || employee.position?.title || null,
    manager_name: employee.manager_name || employee.manager?.full_name || null,
    },
    renewal_case: current.case_id
      ? {
          id: current.case_id,
          case_code: current.case_code,
          employee_intent: current.employee_intent,
          response_due_at: current.response_due_at || null,
        }
      : null,
  };
};

export const buildEvaluationItem = (data) => {
  const current = first(data.groups?.processing_history?.current_case);
  const employee = first(data.groups?.employee_profile);
  const contract = first(data.groups?.current_contract);
  return {
    case_id: data.case_id,
    case_code: data.case_code || current.case_code,
    employee_name: employee.full_name,
    employee_code: employee.employee_code,
    contract_code: contract.contract_code,
    contract_end_date: contract.end_date,
    employee_intent: current.employee_intent,
    employee_responded_at: current.employee_responded_at || null,
    current_stage: current.current_stage,
    manager_evaluated_at: current.manager_evaluated_at || null,
    manager_recommendation: current.manager_recommendation || null,
    manager_name: current.manager_name,
    manager_code: current.manager_code,
    manager_user_id: current.manager_user_id,
    manager_username: current.manager_username,
  };
};
