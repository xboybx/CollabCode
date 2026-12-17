import { NextResponse } from "next/server";

const ONLINECOMPILER_API = "https://api.onlinecompiler.io/api/run-code-sync/";
const WANDBOX_API = "https://wandbox.org/api/compile.json";

interface LanguageConfig {
    onlineCompiler: string;
    wandbox: {
        compiler: string;
        filename: string;
    };
}

// Compiler IDs verified from https://api.onlinecompiler.io/api/compilers/ and https://wandbox.org/api/list.json
const LANGUAGE_MAP: Record<string, LanguageConfig> = {
    javascript: {
        onlineCompiler: "nodejs-24",
        wandbox: { compiler: "nodejs-20.17.0", filename: "prog.js" },
    },
    typescript: {
        onlineCompiler: "typescript-deno",
        wandbox: { compiler: "typescript-5.6.2", filename: "prog.ts" },
    },
    python: {
        onlineCompiler: "python-3.14",
        wandbox: { compiler: "cpython-3.12.7", filename: "prog.py" },
    },
    java: {
        onlineCompiler: "openjdk-25",
        wandbox: { compiler: "openjdk-jdk-22+36", filename: "prog.java" },
    },
    cpp: {
        onlineCompiler: "g++-15",
        wandbox: { compiler: "gcc-13.2.0", filename: "prog.cc" },
    },
    go: {
        onlineCompiler: "go-1.26",
        wandbox: { compiler: "go-1.23.2", filename: "prog.go" },
    },
    rust: {
        onlineCompiler: "rust-1.93",
        wandbox: { compiler: "rust-1.82.0", filename: "prog.rs" },
    },
    csharp: {
        onlineCompiler: "dotnet-csharp-10",
        wandbox: { compiler: "dotnetcore-8.0.402", filename: "prog.cs" },
    },
    php: {
        onlineCompiler: "php-8.5",
        wandbox: { compiler: "php-8.3.12", filename: "prog.php" },
    },
};

interface ExecutionResult {
    output: string | null;
    error: string | null;
    engine: "onlinecompiler" | "wandbox";
}

/** Execute code synchronously using OnlineCompiler.io. */
async function executeWithOnlineCompiler(
    code: string,
    compiler: string,
    apiKey: string,
    input?: string
): Promise<ExecutionResult> {
    const response = await fetch(ONLINECOMPILER_API, {
        method: "POST",
        headers: {
            Authorization: apiKey,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            compiler,
            code,
            ...(typeof input === "string" ? { input } : {}),
        }),
    });

    if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`OnlineCompiler API returned ${response.status}: ${errorBody || response.statusText}`);
    }

    const data = await response.json();
    const output = data.output || "";
    const error = data.error || null;

    return {
        output: output || (error ? null : "No output"),
        error,
        engine: "onlinecompiler",
    };
}

/** Execute code using the keyless Wandbox API as a fallback. */
async function executeWithWandbox(
    code: string,
    compiler: string,
    filename: string
): Promise<ExecutionResult> {
    const response = await fetch(WANDBOX_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            compiler,
            filename,
            code,
            save: false,
        }),
    });

    if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Wandbox API returned ${response.status}: ${errorBody || response.statusText}`);
    }

    const data = await response.json();
    const output = data.program_output || "";
    const compilerError = data.compiler_error || "";
    const programError = data.program_error || "";
    const error = compilerError || programError || null;

    return {
        output: output || (error ? null : "No output"),
        error,
        engine: "wandbox",
    };
}

/* This Route Executes the Code and Returns the Output */
export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { code, language, input } = body;

        if (!code || !language) {
            return NextResponse.json(
                {
                    success: false,
                    error: "Code and Language are required",
                    received: { codeType: typeof code, langType: typeof language },
                },
                { status: 400 }
            );
        }

        const langConfig = LANGUAGE_MAP[language];

        if (!langConfig) {
            console.warn(`[EXECUTION] Unsupported language: ${language}`);
            return NextResponse.json(
                { success: false, error: `Language ${language} is not supported for execution yet.` },
                { status: 400 }
            );
        }

        const rawApiKey = process.env.ONLINECOMPILER_API_KEY?.trim();
        // OnlineCompiler.io rejects a "Bearer " prefix; strip it and any accidental quotes.
        const apiKey = rawApiKey?.replace(/^Bearer\s+/i, "").replace(/^["']|["']$/g, "").trim();

        if (apiKey) {
            try {
                const result = await executeWithOnlineCompiler(code, langConfig.onlineCompiler, apiKey, input);
                return NextResponse.json(
                    {
                        success: true,
                        output: result.output,
                        error: result.error,
                        language,
                        engine: result.engine,
                    },
                    { status: 200 }
                );
            } catch (primaryError) {
                console.error("OnlineCompiler API Error, falling back to Wandbox:", primaryError);
            }
        } else {
            console.warn("[EXECUTION] ONLINECOMPILER_API_KEY is not set; using Wandbox fallback.");
        }

        const fallbackResult = await executeWithWandbox(
            code,
            langConfig.wandbox.compiler,
            langConfig.wandbox.filename
        );

        return NextResponse.json(
            {
                success: true,
                output: fallbackResult.output,
                error: fallbackResult.error,
                language,
                engine: fallbackResult.engine,
            },
            { status: 200 }
        );
    } catch (error: unknown) {
        console.error("Execution error:", error);
        return NextResponse.json(
            { success: false, error: error instanceof Error ? error.message : "System failed to execute code" },
            { status: 500 }
        );
    }
}