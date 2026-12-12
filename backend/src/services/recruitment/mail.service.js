import nodemailer from "nodemailer";

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const formatDateVi = (isoDate) => {
  const [y, m, d] = String(isoDate || "").slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : String(isoDate || "");
};

export const createMailTransporter = () => {
  const mailUser = String(process.env.MAIL_USER || "").trim();
  const mailPass = String(process.env.MAIL_PASS || "").trim();

  if (!mailUser || !mailPass) {
    const err = new Error(
      "Chưa cấu hình email tuyển dụng công ty (MAIL_USER / MAIL_PASS) trong file .env.",
    );
    err.status = 500;
    throw err;
  }

  const customHost = String(process.env.MAIL_HOST || "").trim();
  if (customHost) {
    const port = Number(process.env.MAIL_PORT || 587);
    const secure =
      String(process.env.MAIL_SECURE || "").toLowerCase() === "true" || port === 465;
    return nodemailer.createTransport({
      host: customHost,
      port,
      secure,
      auth: { user: mailUser, pass: mailPass },
    });
  }

  return nodemailer.createTransport({
    service: "gmail",
    auth: { user: mailUser, pass: mailPass },
  });
};

export const sendInterviewInvitationEmail = async ({
  toEmail,
  candidateName,
  jobTitle,
  department,
  interviewDate,
  interviewTime,
  interviewMode,
  interviewLocation,
  interviewer,
  note,
  transporter: existingTransporter = null,
}) => {
  const mailUser = String(process.env.MAIL_USER || "").trim();
  const companyName = String(
    process.env.MAIL_FROM_NAME || process.env.COMPANY_NAME || "Bộ phận Tuyển dụng",
  ).trim();

  const transporter = existingTransporter || createMailTransporter();
  const dateDisplay = formatDateVi(interviewDate);
  const timeDisplay = String(interviewTime || "").slice(0, 5);
  const modeLabel =
    interviewMode === "online" ? "Phỏng vấn trực tuyến (Online)" : "Phỏng vấn trực tiếp tại văn phòng";
  const locationLabel = interviewMode === "online" ? "Link phỏng vấn" : "Địa điểm phỏng vấn";

  const subject = `[Thư mời phỏng vấn] Vị trí ${jobTitle} - ${candidateName}`;

  const textLines = [
    `Kính gửi ${candidateName},`,
    "",
    `Cảm ơn bạn đã quan tâm và ứng tuyển vào vị trí ${jobTitle}${department ? ` (${department})` : ""}.`,
    "Sau khi xem xét hồ sơ ứng tuyển, chúng tôi trân trọng mời bạn tham dự buổi phỏng vấn với thông tin chi tiết như sau:",
    "",
    `- Vị trí ứng tuyển: ${jobTitle}${department ? ` - ${department}` : ""}`,
    `- Thời gian: ${timeDisplay}, ngày ${dateDisplay}`,
    `- Hình thức: ${modeLabel}`,
    `- ${locationLabel}: ${interviewLocation}`,
    ...(interviewer ? [`- Người phỏng vấn / Liên hệ: ${interviewer}`] : []),
    ...(note ? [`- Lưu ý chuẩn bị: ${note}`] : []),
    "",
    "Vui lòng phản hồi lại email này để xác nhận tham dự hoặc thông báo sớm nếu bạn cần điều chỉnh thời gian.",
    "Chúc bạn có một buổi phỏng vấn thật tốt!",
    "",
    `Trân trọng,`,
    `${companyName}`,
    mailUser,
  ];

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #4f46e5, #2563eb); padding: 24px 28px; color: #ffffff;">
        <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.9;">Thư mời phỏng vấn</div>
        <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 700;">Vị trí ${escapeHtml(jobTitle)}</h1>
      </div>
      <div style="padding: 24px 28px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Kính gửi <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>
          Cảm ơn bạn đã quan tâm và gửi hồ sơ ứng tuyển vị trí
          <strong>${escapeHtml(jobTitle)}</strong>${department ? ` thuộc <strong>${escapeHtml(department)}</strong>` : ""}.
          Sau khi đánh giá hồ sơ, chúng tôi trân trọng mời bạn tham dự buổi phỏng vấn theo lịch hẹn cụ thể dưới đây:
        </p>

        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #4f46e5; border-radius: 8px; padding: 16px 18px; margin: 18px 0;">
          <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
            <tr>
              <td style="padding: 6px 8px 6px 0; color: #64748b; width: 170px; vertical-align: top;">Thời gian phỏng vấn:</td>
              <td style="padding: 6px 0; font-weight: 700; color: #0f172a;">${escapeHtml(timeDisplay)} — Ngày ${escapeHtml(dateDisplay)}</td>
            </tr>
            <tr>
              <td style="padding: 6px 8px 6px 0; color: #64748b; vertical-align: top;">Hình thức:</td>
              <td style="padding: 6px 0; font-weight: 600; color: #0f172a;">${escapeHtml(modeLabel)}</td>
            </tr>
            <tr>
              <td style="padding: 6px 8px 6px 0; color: #64748b; vertical-align: top;">${escapeHtml(locationLabel)}:</td>
              <td style="padding: 6px 0; font-weight: 600; color: #1d4ed8; word-break: break-word;">${escapeHtml(interviewLocation)}</td>
            </tr>
            ${
              interviewer
                ? `<tr>
                     <td style="padding: 6px 8px 6px 0; color: #64748b; vertical-align: top;">Người liên hệ / PV:</td>
                     <td style="padding: 6px 0; color: #0f172a;">${escapeHtml(interviewer)}</td>
                   </tr>`
                : ""
            }
            ${
              note
                ? `<tr>
                     <td style="padding: 6px 8px 6px 0; color: #64748b; vertical-align: top;">Ghi chú chuẩn bị:</td>
                     <td style="padding: 6px 0; color: #0f172a; white-space: pre-line;">${escapeHtml(note)}</td>
                   </tr>`
                : ""
            }
          </table>
        </div>

        <p>
          Vui lòng <strong>phản hồi lại email này</strong> để xác nhận tham dự buổi phỏng vấn.
          Nếu có thay đổi về lịch trình, bạn vui lòng thông báo sớm để bộ phận tuyển dụng kịp thời hỗ trợ sắp xếp.
        </p>
        <p style="margin-bottom: 0;">
          Trân trọng,<br />
          <strong>${escapeHtml(companyName)}</strong><br />
          <span style="color: #64748b; font-size: 13px;">${escapeHtml(mailUser)}</span>
        </p>
      </div>
    </div>
  `;

  try {
    const info = await transporter.sendMail({
      from: `"${companyName}" <${mailUser}>`,
      to: toEmail,
      subject,
      text: textLines.join("\n"),
      html,
    });
    return { messageId: info.messageId };
  } catch (error) {
    const isAuthError =
      error?.code === "EAUTH" ||
      Number(error?.responseCode) === 535 ||
      /535|invalid login|username and password not accepted/i.test(String(error?.message || ""));
    const err = new Error(
      isAuthError
        ? "Đăng nhập email công ty (Gmail SMTP) thất bại. Vui lòng kiểm tra MAIL_USER và dùng Mật khẩu ứng dụng (App Password 16 ký tự của Google) cho MAIL_PASS trong file backend/.env."
        : `Gửi email mời phỏng vấn thất bại: ${error?.message || "Lỗi kết nối máy chủ SMTP."}`,
    );
    err.status = 502;
    err.isAuthError = isAuthError;
    throw err;
  }
};
