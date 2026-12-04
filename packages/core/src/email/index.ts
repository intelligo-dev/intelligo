export {
  sendEmail,
  type SendEmailParams,
  type SendEmailWithComponentParams,
  type SendEmailResult,
} from "./send";
export {
  getEmailProvider,
  resetEmailProviderCache,
  setEmailProvider,
  type EmailProvider,
  type EmailProviderName,
  type EmailSendParams,
  type EmailTemplateRef,
  ResendProvider,
  LoopsProvider,
  ConsoleProvider,
} from "./provider";
export {
  setEmailCopy,
  type EmailCopy,
  type EmailCopyRequest,
  type EmailCopyResolver,
} from "./copy";
export { emailBrand, type EmailBrand } from "./brand";
export * from "./templates";
export * from "./senders";
