export const getContractRenewalRoute = (hash) => {
  const match = String(hash || "").match(
    /^#\/contract-renewals\/(\d+)(?:\/([a-z-]+))?(?:\?(.*))?$/,
  );
  if (!match) return null;
  const params = new URLSearchParams(match[3] || "");
  const caseId = Number(params.get("case"));
  const employeeId = Number(params.get("employee"));
  return {
    contractId: Number(match[1]),
    view: match[2] || "detail",
    caseId: Number.isInteger(caseId) && caseId > 0 ? caseId : null,
    employeeId: Number.isInteger(employeeId) && employeeId > 0 ? employeeId : null,
  };
};

export const getContractRenewalIdFromHash = (hash) =>
  getContractRenewalRoute(hash)?.contractId || null;
