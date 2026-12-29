class Agentgear < Formula
  desc "Multi-agent CLI for installing and publishing AgentGear skills, plugins, and MCP servers"
  homepage "https://github.com/mickeysh/agentgear"
  url "https://github.com/mickeysh/agentgear/releases/download/v0.3.3/agentgear.mjs"
  sha256 "d8ed445d961e3e09e4fa499dad589712cdf2043968b7b650fe52f7c31614930d"
  license "Apache-2.0"

  depends_on "node"

  def install
    libexec.install "agentgear.mjs"
    chmod 0755, libexec/"agentgear.mjs"
    (bin/"agentgear").write <<~EOS
      #!/bin/bash
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/agentgear.mjs" "$@"
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/agentgear --version")
  end
end
