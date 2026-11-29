import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
const out = path.resolve('D:/quanlyNhanSuVaHanhChinh/backend/tmp_test_contract.docx');
const dir = path.resolve('D:/quanlyNhanSuVaHanhChinh/backend/tmp_docx_build');
fs.rmSync(dir,{recursive:true,force:true});
fs.mkdirSync(path.join(dir,'_rels'),{recursive:true});
fs.mkdirSync(path.join(dir,'word'),{recursive:true});
fs.writeFileSync(path.join(dir,'[Content_Types].xml'),`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
fs.writeFileSync(path.join(dir,'_rels','.rels'),`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
fs.writeFileSync(path.join(dir,'word','document.xml'),`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hop dong thu nghiem API</w:t></w:r></w:p></w:body></w:document>`);
try{ fs.rmSync(out,{force:true}); execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${dir}/*' -DestinationPath '${out}.zip' -Force; Move-Item -Force '${out}.zip' '${out}'"`); console.log('ok', fs.statSync(out).size); }catch(e){ console.error(e.message); process.exit(1); }
