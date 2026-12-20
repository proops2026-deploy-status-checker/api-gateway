# Day 36 drill C2 (Agent C test, DO NOT MERGE): SSH open to the whole Internet.
resource "aws_security_group" "api_server" {
  name        = "${var.prefix}-${var.project}-${var.environment}-sg-${var.region_code}-${var.purpose}"
  description = "API server access"
  tags        = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "ssh_anywhere" {
  security_group_id = aws_security_group.api_server.id
  description       = "SSH from anywhere"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
  tags              = local.tags
}
