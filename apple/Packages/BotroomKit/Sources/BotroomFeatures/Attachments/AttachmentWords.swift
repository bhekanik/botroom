import BotroomCore
import BotroomDesign

extension Copy {
  static func attachmentProblem(_ problem: AttachmentProblem) -> String {
    switch problem {
    case .tooMany: String(localized: "A message can have up to four files.")
    case .folder: String(localized: "A folder can’t be attached. Choose the files in it.")
    case .empty(let name): String(localized: "\(name) is empty.")
    case .fileTooLarge(let name): String(localized: "\(name) is over 25 MB, the most a file can be.")
    case .textTooLarge(let name): String(localized: "\(name) is over 256 KB, the most a text file can be.")
    case .notPlainText(let name): String(localized: "\(name) isn’t UTF-8 text, so it can’t be attached as a .txt file.")
    case .unreadable(let name): String(localized: "\(name) couldn’t be read. Choose it again.")
    case .notSaved: String(localized: "There isn’t room on this device to keep that file.")
    case .couldntUpload: String(localized: "A file couldn’t upload. Check the connection, then retry.")
    case .refused(let message): message.isEmpty ? String(localized: "A file couldn’t upload.") : message
    }
  }
}
