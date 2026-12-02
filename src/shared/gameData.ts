export interface QuizQuestion {
  id: number;
  question: string;
  options: [string, string, string, string];
  correctOption: 1 | 2 | 3 | 4;
  explanation: string;
}

export const QUESTION_BANK: QuizQuestion[] = [
  {
    id: 1,
    question: 'Which language is used in the .NET programs?',
    options: ['Java', 'C#', 'Python', 'Ruby'],
    correctOption: 2,
    explanation: 'The .NET programs teach C# for ASP.NET Core apps.',
  },
  {
    id: 2,
    question: 'Which language do you learn from scratch in the SAP program?',
    options: ['ABAP', 'Swift', 'Kotlin', 'Go'],
    correctOption: 1,
    explanation: 'The SAP program teaches ABAP from the beginning.',
  },
  {
    id: 3,
    question: 'Which tool packages an app and everything it needs into a container?',
    options: ['Git', 'Excel', 'Docker', 'Photoshop'],
    correctOption: 3,
    explanation: 'Docker packages an app and its dependencies so it can run consistently in compatible environments.',
  },
  {
    id: 4,
    question: 'Which tool is used for version control?',
    options: ['Docker', 'Git', 'Power BI', 'Stripe'],
    correctOption: 2,
    explanation: 'Git tracks changes to code.',
  },
  {
    id: 5,
    question: 'Which language is used to query relational databases?',
    options: ['HTML', 'CSS', 'SQL', 'C++'],
    correctOption: 3,
    explanation: 'SQL is the standard database query language.',
  },
  {
    id: 6,
    question: 'According to the January 2025 PYPL ranking cited on EPAM’s Python page, which language ranked first?',
    options: ['Python', 'Java', 'C#', 'PHP'],
    correctOption: 1,
    explanation: 'EPAM cites the January 2025 PYPL ranking, which placed Python first.',
  },
  {
    id: 7,
    question: 'Which language is used in the featured Ukraine automated testing program?',
    options: ['JavaScript', 'C#', 'Ruby', 'Java'],
    correctOption: 4,
    explanation: 'The featured course is Automated Testing in Java.',
  },
  {
    id: 8,
    question: 'Which language is used in the featured Lithuania automated testing program?',
    options: ['JavaScript', 'Java', 'Python', 'ABAP'],
    correctOption: 1,
    explanation: 'The featured course is Automated Testing in JavaScript.',
  },
  {
    id: 9,
    question: 'Fill in the blank. Data “blank” Engineering makes sure data is accurate and trustworthy.',
    options: ['Speed', 'Quality', 'Color', 'Storage'],
    correctOption: 2,
    explanation: 'Data Quality Engineering keeps data reliable.',
  },
  {
    id: 10,
    question: 'Fill in the blank. Data “blank” turns raw data into charts and dashboards.',
    options: ['Deletion', 'Encryption', 'Migration', 'Visualization'],
    correctOption: 4,
    explanation: 'Data Visualization presents data so people can understand it.',
  },
];

export type GamePhase =
  | 'outside'
  | 'entering'
  | 'exploring'
  | 'narrating'
  | 'listening'
  | 'confirming'
  | 'failed'
  | 'victory';

export interface PlayerState {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radioActive: boolean;
  hasHostAudio: boolean;
  joinedAt: number;
}

export interface PendingSelection {
  optionIndex: 1 | 2 | 3 | 4;
  playerId: string;
  checkpoint: number;
  phaseSeq: number;
}

export interface AnswerOutcome {
  correct: boolean;
  selectedOption: 1 | 2 | 3 | 4;
  correctOption: 1 | 2 | 3 | 4;
  explanation: string;
  checkpoint: number;
  answererName: string;
  seq: number;
}

export interface RoomState {
  roomId: string;
  phase: GamePhase;
  checkpoint: number;
  score: number;
  attempt: number;
  phaseSeq: number;
  unlockedDoors: number[];
  players: PlayerState[];
  activeAnswererId: string | null;
  pendingSelection: PendingSelection | null;
  lastOutcome: AnswerOutcome | null;
  withSound: boolean;
}

export interface AssetStatusResponse {
  mode: 'glb' | 'photos' | 'dev';
  files: {
    glb: string | null;
    exterior: string | null;
    openDoor: string | null;
    lobby: string | null;
    signage: string | null;
  };
}

export function formatForSpeech(text: string): string {
  return text
    .replace(/ASP\.NET/gi, 'A S P dot net')
    .replace(/\.NET/gi, 'dot net')
    .replace(/C#/g, 'C sharp')
    .replace(/C\+\+/g, 'C plus plus')
    .replace(/\bABAP\b/g, 'A B A P')
    .replace(/\bSQL\b/g, 'S Q L')
    .replace(/\bPYPL\b/g, 'P Y P L')
    .replace(/\bEPAM’s\b/g, 'E PAMs')
    .replace(/\bEPAM's\b/g, 'E PAMs')
    .replace(/\bEPAM\b/g, 'E PAM')
    .replace(/\bHTML\b/g, 'H T M L')
    .replace(/\bCSS\b/g, 'C S S')
    .replace(/\bPHP\b/g, 'P H P')
    .replace(/\bPower BI\b/gi, 'Power B I')
    .replace(/“blank”/g, 'blank')
    .replace(/"blank"/g, 'blank');
}
