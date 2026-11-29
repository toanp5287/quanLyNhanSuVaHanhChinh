import dotenv from 'dotenv'; dotenv.config();
import jwt from 'jsonwebtoken';
const base='http://127.0.0.1:18080';
const contractId=210002;
const token=jwt.sign({user_id:3,employee_id:2,role_id:'HR_ADMIN',data_scope:'ALL',permissions:['HR.CONTRACT_MANAGE','HR.PROFILE_MANAGE','HR.PROFILE_VIEW']}, process.env.JWT_SECRET,{expiresIn:'15m'});
const res=await fetch(`${base}/contracts/${contractId}`,{headers:{Authorization:`Bearer ${token}`}});
const d=await res.json();
console.log(JSON.stringify({
  success:d.success,
  contract:{id:d.contract?.id,code:d.contract?.contract_code,status:d.contract?.status,approval_status:d.contract?.approval_status,employee_id:d.contract?.employee_id},
  file:d.file?{id:d.file.id,version_no:d.file.version_no,file_path:d.file.file_path,stored_name:d.file.stored_name,contract_id:d.file.contract_id}:null,
  versions:d.versions?.map(v=>({id:v.id,version_no:v.version_no,contract_id:v.contract_id})),
  history:d.history?.map(h=>({id:h.id,action:h.action,actor_id:h.actor_id,created_at:h.created_at,note:h.note})),
  submissions:d.submissions?.length,
  signing:d.signing?.official_file
}));
